(async () => {
  'use strict';
  const $ = id => document.getElementById(id);
  // Incrustado dentro de SmartIT (iframe) en vez de en una pestaña propia.
  const embedded = window.top !== window;
  if (embedded) document.body.classList.add('embedded');
  // #<clave>[&nosave]: export recién hecho («nosave» si se eligió «Ahora no» en la configuración).
  // #saved=<carpeta>&back=<texto>: incidencia guardada, abierta desde «Ver guardadas» o desde Relacionadas,
  // con una flecha para volver a lo anterior.
  const hashParts = location.hash.slice(1).split('&');
  const hashParams = new URLSearchParams(hashParts.filter(p => p.includes('=')).join('&'));
  const savedFolder = hashParams.get('saved');
  const backLabel = hashParams.get('back');
  const key = hashParts[0].includes('=') ? '' : hashParts[0];
  const noSave = hashParts.includes('nosave');
  const savedMode = !!savedFolder;
  // Volver a lo anterior: el marco padre (SmartIT o «Ver guardadas») quita esta capa; en una pestaña suelta, atrás.
  const goBack = () => { if (embedded) parent.postMessage({ sie: 'viewer-back' }, '*'); else history.back(); };
  if (backLabel) {
    $('back-label').textContent = backLabel;
    $('back').hidden = false;
    $('back').addEventListener('click', goBack);
  }
  if (!embedded) window.addEventListener('hashchange', () => location.reload());
  let data = null;
  if (savedMode) {
    let r = null;
    try { r = await chrome.runtime.sendMessage({ type: 'load-saved', folder: savedFolder }); } catch (_) {}
    data = r && r.ok ? r.data : null;
    if (!data) {
      $('title').textContent = 'No se pudo abrir la incidencia guardada';
      $('lede').textContent = r && r.reason === 'permission' ? 'Falta el permiso de la carpeta: vuelve a «Ver guardadas» y pulsa «Dar permiso».'
        : r && r.reason === 'not-found' ? 'No tiene los datos para el visor: ábrela una vez en SmartIT para poder verla aquí.'
          : 'No se encuentra en tu carpeta.';
      if (embedded) requestAnimationFrame(() => parent.postMessage({ sie: 'viewer-ready' }, '*'));
      return;
    }
  } else {
    const store = await chrome.storage.local.get(key);
    data = store[key];
  }
  if (!data) {
    $('title').textContent = 'No hay datos para mostrar';
    $('lede').textContent = 'Vuelve a pulsar el icono de exportar en SmartIT.';
    return;
  }

  const h = data.header || {};
  // Etiquetas de la incidencia (ver «etiquetas» más abajo).
  const tagState = { tags: [], loaded: false, known: [] };
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const svg = paths => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
  const ICON = {
    image: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 15l5-4 4 3 3-2 6 4"/>'),
    clip: svg('<path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/>'),
    file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>')
  };
  const shortDate = s => (s || '').replace(/:\d{2}$/, '');
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  document.title = `${h.number || 'Incidencia'} – ${h.summary || ''}`;
  $('number').textContent = h.number || '';
  $('title').textContent = h.summary || h.number || 'Incidencia';
  if (data.sourceUrl) { $('source').href = data.sourceUrl; $('source').hidden = false; }

  // ---------- adjuntos ----------
  const IMG_EXT = /\.(png|jpe?g|gif|bmp|webp|svg)$/i;
  const attachments = [];
  (data.activity || []).forEach(e => (e.attachments || []).forEach(a =>
    attachments.push({ ...a, date: e.date, author: e.author, entry: e, orig: a })));
  // data: URL -> blob: URL (Chrome no deja abrir data: en una pestaña nueva).
  const dataUrlToBlobUrl = du => {
    const [head, b64] = du.split(',');
    const mime = head.match(/data:([^;]+)/)[1];
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  };
  attachments.forEach(a => { if (a.dataUrl) a.url = dataUrlToBlobUrl(a.dataUrl); });
  const isImage = a => IMG_EXT.test(a.name) || /^image\//.test(a.mime || '');
  // Imagen completa si se pudo descargar; si no, la miniatura que da SmartIT.
  const imgSrc = a => (isImage(a) && (a.url || a.iconSrc)) || '';

  // ---------- recuadro ⓘ: de dónde sale cada archivo ----------
  const pop = document.createElement('div');
  pop.className = 'origin-pop';
  pop.hidden = true;
  document.body.appendChild(pop);
  const fmtSize = n => !n ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
  let popFor = null;

  // ---------- contexto de cada adjunto ----------
  const toTs = s => {
    const m = (s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)).getTime() : 0;
  };
  // Notas automáticas que solo dicen "Attachment for an incident entry - a.png, b.jpg".
  const isGenericBody = (body, names) => {
    const b = (body || '').trim();
    if (!b) return true;
    if (/^(attachment for|adjunto)/i.test(b)) return true;
    let rest = b;
    names.forEach(n => { rest = rest.split(n).join(''); });
    return rest.replace(/[\s,;.\-–]+/g, '').length < 8;
  };
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Fragmento alrededor de una mención: el texto que la precede (hasta ~450 caracteres,
  // empezando en un inicio de línea) y la línea de la propia mención.
  function snippetAround(text, idx, len) {
    let from = Math.max(0, idx - 450);
    if (from > 0) {
      const nl = text.indexOf('\n', from);
      if (nl >= 0 && nl < idx) from = nl + 1;
    }
    const endLine = text.indexOf('\n', idx + len);
    const to = endLine < 0 ? text.length : endLine;
    const s = text.slice(from, to).replace(/\n{3,}/g, '\n\n').trim();
    return (from > 0 ? '…' : '') + s;
  }
  // Formas en que el texto puede nombrar un adjunto. El nombre completo siempre vale; el nombre sin
  // extensión solo si no puede confundirse con texto normal: "image002", "captura-login", "IMG_1234"…
  // pero no "correo" (una palabra) ni "0320121551" (un número que puede ser un dato del cliente).
  const looksLikeFileName = st => /^(image|imagen|img)[\s_-]*\d+$/i.test(st) ||
    (/[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(st) && /\d/.test(st)) || (/[\s_.-]/.test(st.trim()) && st.trim().length >= 6);
  const nameForms = a => {
    const stem = a.name.replace(/\.[^.]+$/, '');
    const forms = [a.name];
    [stem, stem.replace(/\s*\(\d+\)$/, '')].forEach(st => { if (st.length >= 4 && looksLikeFileName(st)) forms.push(st); });
    return [...new Set(forms)];
  };
  function findMentions(a) {
    const stems = nameForms(a);
    const sources = [{ label: 'Descripción de la incidencia', text: data.description || '' }];
    (data.activity || []).forEach(e => {
      if (e === a.entry || !e.body) return;
      sources.push({ label: `Nota del ${e.date}${e.author ? ' · ' + e.author : ''}`, text: e.body });
    });
    const found = [];
    for (const src of sources) {
      for (const s of stems) {
        const m = new RegExp('(?<![\\w.])' + escRe(s) + '(?![\\w])', 'i').exec(src.text);
        if (m) { found.push({ label: `Mencionada en: ${src.label}`, text: snippetAround(src.text, m.index, m[0].length) }); break; }
      }
    }
    return found;
  }
  // Notas con texto real escritas casi a la vez (±2 min) que la nota del adjunto.
  function sameMomentNotes(a) {
    const e = a.entry || {};
    const t = toTs(e.date);
    if (!t) return [];
    return (data.activity || [])
      .filter(o => o !== e && o.body && Math.abs(toTs(o.date) - t) <= 120000 &&
        !isGenericBody(o.body, (o.attachments || []).map(x => x.name)))
      .map(o => ({ label: `Nota del mismo momento (${o.date}${o.author ? ' · ' + o.author : ''})`, text: o.body }));
  }
  function attachmentContext(a) {
    const e = a.entry || {};
    const names = (e.attachments || []).map(x => x.name);
    const ctx = [];
    if (!isGenericBody(e.body, names)) ctx.push({ label: 'Comentario de la nota', text: e.body.trim() });
    ctx.push(...findMentions(a), ...sameMomentNotes(a));
    return ctx;
  }
  const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

  function showOrigin(a, anchor) {
    if (popFor === a && !pop.hidden) { pop.hidden = true; popFor = null; return; }
    const e = a.entry || {};
    const rows = [
      ['Origen', 'Nota de la actividad'],
      ['Tipo', e.type],
      ['Autor', e.author],
      ['Fecha', e.date],
      ['Visibilidad', e.access],
      ['ID de la nota', e.id],
      ['Archivo', [a.name, fmtSize(a.size)].filter(Boolean).join(' · ')]
    ].filter(([, v]) => v);
    pop.innerHTML = '<dl></dl>';
    const dl = pop.querySelector('dl');
    rows.forEach(([k, v]) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.append(dt, dd);
    });
    const ctx = attachmentContext(a);
    if (!ctx.length) {
      const none = document.createElement('div');
      none.className = 'pop-body muted';
      none.textContent = 'La nota no tiene comentario y el archivo no se menciona en la descripción ni en otras notas.';
      pop.appendChild(none);
    }
    ctx.forEach(c => {
      const sec = document.createElement('div');
      sec.className = 'pop-body';
      const h = document.createElement('div'); h.className = 'pop-h'; h.textContent = c.label;
      const t = document.createElement('div'); t.textContent = clip(c.text, 700);
      sec.append(h, t);
      pop.appendChild(sec);
    });
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    pop.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
    pop.style.top = (r.bottom + 6 + scrollY) + 'px';
    popFor = a;
  }
  document.addEventListener('click', ev => {
    if (!pop.hidden && !pop.contains(ev.target) && !ev.target.closest('.info-btn')) { pop.hidden = true; popFor = null; }
  });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { pop.hidden = true; popFor = null; } });

  // ---------- modal ----------
  let current = -1;
  const viewable = () => attachments.map((a, i) => (imgSrc(a) ? i : -1)).filter(i => i >= 0);
  function openModal(i) {
    const a = attachments[i];
    const src = imgSrc(a);
    if (!src) {
      if (a.url) window.open(a.url, '_blank'); // PDF, texto…: se abre en pestaña nueva
      return;
    }
    current = i;
    $('modal-img').src = src;
    $('modal-cap').textContent = `${a.name} — ${a.date} · ${a.author}`;
    const dl = $('modal-dl');
    dl.hidden = !a.url;
    if (a.url) { dl.href = a.url; dl.download = a.name; }
    const m = $('modal');
    clearTimeout(closeTimer);
    m.classList.remove('closing');
    if (m.hidden) m.hidden = false; // la animación de entrada la hace el CSS al mostrarse
    else { const img = $('modal-img'); img.classList.remove('swap'); void img.offsetWidth; img.classList.add('swap'); }
  }
  let closeTimer;
  function closeModal() {
    const m = $('modal');
    if (m.hidden || m.classList.contains('closing')) return;
    current = -1;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    m.classList.add('closing');
    closeTimer = setTimeout(() => { m.hidden = true; m.classList.remove('closing'); }, reduce ? 0 : 170);
  }
  function step(d) {
    const list = viewable();
    if (!list.length) return;
    const pos = list.indexOf(current);
    openModal(list[(pos + d + list.length) % list.length]);
  }
  $('modal-close').onclick = closeModal;
  $('modal-prev').onclick = () => step(-1);
  $('modal-next').onclick = () => step(1);
  $('modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', e => {
    if ($('modal').hidden || $('modal').classList.contains('closing')) return;
    if (e.key === 'Escape') closeModal();
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });

  // ---------- texto ----------
  const indent = (s, pad = '  ') => s.split('\n').join('\n' + pad);
  // files (opcional): Map adjunto -> ruta relativa dentro de la carpeta guardada; si existe, se enlaza cada adjunto.
  function buildText(files) {
    const withSystem = true; // los eventos automáticos se muestran siempre
    const withFields = true; // los datos de la ficha van siempre
    const L = [];
    L.push(`# ${[h.number, h.summary].filter(Boolean).join(' — ')}`);
    if (data.sourceUrl) L.push(`URL: ${data.sourceUrl}`);
    [['Estado', h.status], ['Prioridad', h.priority], ['Fecha de creación', h.created],
      ['Última modificación', h.modified], ['Siguiente SLA', closedNow ? '' : h.sla]].forEach(([k, v]) => v && L.push(`${k}: ${v}`));
    if (tagState.tags.length) L.push(`Etiquetas: ${tagState.tags.join(', ')}`);
    L.push('');
    if (data.summary && data.summary.markdown) {
      const meta = [data.summary.by && `por ${data.summary.by}`, data.summary.date].filter(Boolean).join(', ');
      L.push('## Resumen de HelixGPT' + (meta ? ` (generado ${meta})` : ''), data.summary.markdown, '');
    }
    if (data.description) { L.push('## Descripción', data.description, ''); }
    if (withFields && data.fields && data.fields.length) {
      L.push('## Datos de la incidencia');
      data.fields.forEach(f => L.push(`- ${f.label}: ${indent(f.value)}`));
      L.push('');
    }
    if (teamSteps.length >= 2) {
      L.push(`## Recorrido entre equipos (${teamSteps.length} pasos)`);
      teamSteps.forEach((s, i) => {
        const tags = [s.reopened && 'reabierta', s.closed && `cerrada: ${s.closedAs}`, i === teamSteps.length - 1 && !s.closed && 'actual'].filter(Boolean);
        L.push(`${i + 1}. [${s.date}] ${s.group}${s.by ? ` (por ${s.by})` : ''}${tags.length ? ` — ${tags.join(', ')}` : ''}`);
      });
      L.push('');
    }
    const entries = (data.activity || []).filter(e => withSystem || e.isNote || (e.attachments || []).length);
    L.push(`## Actividad (${entries.length} entradas, de la más antigua a la más reciente)`);
    entries.forEach(e => {
      const head = [e.type, e.author].filter(Boolean).join(' — ');
      L.push('', `### [${e.date}] ${head || '(evento)'}${e.access ? ` (${e.access})` : ''}`);
      if (e.body) L.push(e.body);
      if ((e.attachments || []).length) L.push(`Adjuntos: ${e.attachments.map(a => a.name).join(', ')}`);
    });
    if (attachments.length) {
      L.push('', '## Adjuntos');
      attachments.forEach(a => {
        const where = findMentions(a).map(m => m.label.replace(/^Mencionada en: /, ''));
        L.push(`- ${a.name} (${a.date}, ${a.author})${where.length ? ` — mencionado en: ${where.join('; ')}` : ''}`);
        if (files) {
          const f = files.get(a);
          if (f) L.push(isImage(a) ? `  ![${a.name}](${encodeURI(f)})` : `  [${a.name}](${encodeURI(f)})`);
          else L.push('  (no incluido: no se pudo cargar)');
        }
      });
    }
    return L.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }
  // Texto con las menciones a adjuntos convertidas en etiquetas pulsables.
  const mentionList = attachments.flatMap((a, i) => nameForms(a).map(s => ({ s, i }))).sort((x, y) => y.s.length - x.s.length);
  const mentionRe = mentionList.length
    ? new RegExp('(?<![\\w.])(' + mentionList.map(m => escRe(m.s)).join('|') + ')(?![\\w])', 'gi') : null;
  function richText(target, text) {
    if (!mentionRe) { target.append(text); return; }
    let last = 0;
    text.replace(mentionRe, (match, _g, idx) => {
      target.append(text.slice(last, idx));
      const hit = mentionList.find(m => m.s.toLowerCase() === match.toLowerCase());
      const chip = el('button', 'chip');
      chip.type = 'button';
      chip.innerHTML = ICON.image;
      chip.append(attachments[hit.i].name);
      chip.addEventListener('click', () => openModal(hit.i));
      target.appendChild(chip);
      last = idx + match.length;
      return match;
    });
    target.append(text.slice(last));
  }

  // ---------- recorrido entre equipos ----------
  // Grupos de soporte por los que ha pasado la incidencia, en orden, a partir de la actividad:
  // "El Grupo de soporte ha cambiado a: X" y "Asignado a X por Y" (cuando X es un grupo, no una persona).
  const GROUP_HINT = /^(soporte|support|equipo|grupo|mesa|cau|service ?desk|help ?desk|nivel|n[123]\b|l[123]\b|sistemas|operaciones|desarrollo|plataforma|infraestructura|redes|seguridad|comunicaciones|aplicaciones|explotaci)/i;
  const groupEvents = new Map(); // entrada de la actividad -> grupo al que pasa
  function teamPath() {
    const known = new Set();
    (data.fields || []).filter(f => /^grupo de soporte$/i.test(f.label)).forEach(f => known.add(f.value.trim().toLowerCase()));
    const people = new Set((data.activity || []).map(e => (e.author || '').trim().toLowerCase()).filter(Boolean));
    (data.fields || []).filter(f => /^asignado a$/i.test(f.label)).forEach(f => people.add(f.value.trim().toLowerCase()));
    const textOf = e => [e.type, e.action, e.body].filter(Boolean).join('\n');
    const R_CHANGED = /grupo de soporte ha cambiado a:?\s*(.+?)\s*$/im;
    const R_ASSIGNED = /asignad[oa] a:?\s+(.+?)\s+por\s+(.+?)\s*$/im;
    (data.activity || []).forEach(e => { const m = R_CHANGED.exec(textOf(e)); if (m) known.add(m[1].toLowerCase()); });

    // Estados: "Estado marcado: "Resuelto" por …". Cerrada = Resuelto/Cerrado/Cancelado;
    // un estado abierto después de uno cerrado es una reapertura.
    const R_STATUS = /estado marcado:?\s*["«“]?([^"»”\n]+?)["»”]?(?:\s+por\s|$)/im;
    const isClosed = st => /resuelt|cerrad|cancelad/i.test(st);
    const near = (d1, d2) => Math.abs(toTs(d1) - toTs(d2)) <= 120000;
    const steps = [];
    let closed = false;
    (data.activity || []).forEach(e => {
      const t = textOf(e);
      const last = steps[steps.length - 1];
      const st = R_STATUS.exec(t);
      if (st && last) {
        if (isClosed(st[1])) { closed = true; last.closed = true; last.closedAs = st[1].trim(); }
        else if (closed) {
          closed = false;
          // Reapertura: abre un paso nuevo (aunque siga en el mismo equipo), salvo que el paso
          // actual acabe de empezar (cambio de grupo en el mismo momento), que pasa a ser el reabierto.
          if (last.date && near(last.date, e.date) && !last.closed) last.reopened = true;
          else steps.push({ group: last.group, date: e.date, by: '', reopened: true });
        }
        return;
      }
      let group = null, by = '';
      const c = R_CHANGED.exec(t);
      const a = R_ASSIGNED.exec(t);
      if (c) { group = c[1]; by = e.author || ''; }
      else if (a) {
        const x = a[1].replace(/^["«“]|["»”]$/g, '').trim();
        const lx = x.toLowerCase();
        if (known.has(lx) || (!people.has(lx) && GROUP_HINT.test(x))) { group = x; by = a[2]; }
      }
      if (!group) return;
      groupEvents.set(e, group);
      if (last && last.group.toLowerCase() === group.toLowerCase()) { if (!last.by) last.by = by; return; } // mismo grupo
      // Reabierta justo antes de pasar a otro equipo: la reapertura pertenece al equipo nuevo.
      if (last && last.reopened && !last.closed && near(last.date, e.date) && !last.by) {
        last.group = group; last.by = by; last.date = e.date; return;
      }
      steps.push({ group, date: e.date, by });
    });
    return steps;
  }
  const teamSteps = teamPath();

  // Previsualización de un adjunto (imagen) que abre la vista a pantalla completa.
  function previewEl(i, size) {
    const a = attachments[i];
    const src = imgSrc(a);
    if (!src) return null;
    const b = el('button', 'preview ' + size);
    b.type = 'button';
    b.title = `Ver ${a.name} a pantalla completa`;
    const img = el('img'); img.alt = a.name; img.src = src; img.loading = 'lazy';
    const cap = el('span', 'cap'); cap.innerHTML = ICON.image; cap.append(a.name);
    b.append(img, cap);
    b.addEventListener('click', () => openModal(i));
    return b;
  }
  // Si un párrafo es solo la mención de una imagen (p. ej. "image002"), devuelve su índice.
  function soleMention(par) {
    const t = par.trim().toLowerCase();
    const hit = mentionList.find(m => m.s.toLowerCase() === t);
    return hit ? hit.i : -1;
  }

  // Pinta el Markdown sencillo del resumen (listas anidadas, **negritas**) sin usar HTML ajeno.
  function renderMiniMarkdown(target, md) {
    const inlineInto = (node, text) => {
      text.split(/(\*\*[^*]+\*\*)/).forEach(part => {
        if (/^\*\*[^*]+\*\*$/.test(part)) node.appendChild(el('strong', '', part.slice(2, -2)));
        else if (part) node.append(part);
      });
    };
    const stack = [{ depth: -1, node: target }];
    md.split('\n').forEach(line => {
      const m = line.match(/^(\s*)- (.*)$/);
      if (!m) {
        stack.length = 1;
        if (line.trim()) { const p = el('p'); inlineInto(p, line.trim()); target.appendChild(p); }
        return;
      }
      const depth = Math.floor(m[1].length / 2);
      while (stack.length > 1 && stack[stack.length - 1].depth >= depth) stack.pop();
      let parent = stack[stack.length - 1];
      let ul;
      if (parent.depth === -1) {
        ul = target.lastElementChild && target.lastElementChild.tagName === 'UL' && stack.length === 1 && target.lastElementChild.dataset.root ? target.lastElementChild : null;
        if (!ul) { ul = el('ul'); ul.dataset.root = '1'; target.appendChild(ul); }
      } else {
        const li = parent.node;
        ul = li.lastElementChild && li.lastElementChild.tagName === 'UL' ? li.lastElementChild : li.appendChild(el('ul'));
      }
      const li = el('li');
      inlineInto(li, m[2]);
      ul.appendChild(li);
      stack.push({ depth, node: li });
    });
  }


  // ---------- tiempos ----------
  const DAY = 86400000, HOUR = 3600000, MIN = 60000;
  function fmtDur(ms, long) {
    if (ms < MIN) return long ? 'menos de 1 min' : '<1 min';
    const d = Math.floor(ms / DAY), hh = Math.floor((ms % DAY) / HOUR), mm = Math.floor((ms % HOUR) / MIN);
    if (long) {
      if (d) return `${d} ${d === 1 ? 'día' : 'días'}${hh ? ` y ${hh} h` : ''}`;
      if (hh) return `${hh} h${mm ? ` y ${mm} min` : ''}`;
      return `${mm} min`;
    }
    if (d) return `${d} d${hh ? ` ${hh} h` : ''}`;
    if (hh) return `${hh} h${mm ? ` ${mm} min` : ''}`;
    return `${mm} min`;
  }
  const dayMonth = s => { const m = (s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/); return m ? `${+m[1]} ${MON[+m[2] - 1]}, ${m[4].padStart(2, '0')}:${m[5]}` : s; };
  const longDay = s => { const m = (s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${+m[1]} de ${MONTHS[+m[2] - 1]}` : ''; };
  const isClosedStatus = st => /resuelt|cerrad|cancelad|completad/i.test(st || '');
  const closedNow = isClosedStatus(h.status);
  const R_STATUS = /estado marcado:?\s*["«“]?([^"»”\n]+?)["»”]?(?:\s+por\s|$)/im;
  const textOfEntry = e => [e.type, e.action, e.body].filter(Boolean).join('\n');
  const activity = data.activity || [];
  const startTs = toTs(h.created) || (activity[0] && toTs(activity[0].date)) || 0;
  // Fin: si está cerrada, el último cierre; si no, el momento de la exportación.
  let endTs = Date.parse(data.exportedAt) || Date.now();
  if (closedNow) {
    const lastClose = [...activity].reverse().find(e => { const m = R_STATUS.exec(textOfEntry(e)); return m && isClosedStatus(m[1]); });
    if (lastClose) endTs = toTs(lastClose.date) || endTs;
  }
  const GAP_MIN = 2 * HOUR; // un hueco de más de 2 h cuenta como tiempo sin actividad

  // ---------- colores por equipo ----------
  const teamKeys = [...new Set(teamSteps.map(s => s.group.toLowerCase()))];
  const teamColor = g => `var(--t${Math.max(0, teamKeys.indexOf((g || '').toLowerCase())) % 8})`;
  const stepAt = ts => { let s = null; for (const st of teamSteps) { if (toTs(st.date) <= ts) s = st; else break; } return s; };

  // ---------- estado (junto al número) y siguiente SLA (arriba de la tarjeta Tiempo) ----------
  (() => {
    const st = (h.status || '').trim();
    const chip = $('status-chip');
    if (st) {
      const key = st.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '-');
      chip.dataset.st = key;
      chip.textContent = st.charAt(0).toUpperCase() + st.slice(1).toLowerCase();
      chip.hidden = false;
    }
    const slaTs = toTs(h.sla);
    const block = $('sla-block');
    if (!slaTs || closedNow) return;
    const paused = /pendiente/i.test(st);
    const DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
    const when = ts => {
      const d = new Date(ts), now = new Date();
      const day0 = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
      const diff = Math.round((day0(d) - day0(now)) / 86400000);
      const label = diff === 0 ? 'hoy' : diff === 1 ? 'mañana' : diff === -1 ? 'ayer'
        : `${DAYS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`;
      return `${label} · ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const span = ms => {
      const min = Math.max(1, Math.round(ms / 60000));
      const d = Math.floor(min / 1440), hh = Math.floor(min % 1440 / 60), mm = min % 60;
      if (d) return `${d} d${hh ? ` ${hh} h` : ''}`;
      if (hh) return `${hh} h${mm ? ` ${mm} min` : ''}`;
      return `${mm} min`;
    };
    const createdTs = toTs(h.created);
    const total = createdTs ? slaTs - createdTs : 0;
    const m = (h.created || '').match(/(\d{1,2})\/(\d{1,2})\/\d{4}\s+(\d{1,2}):(\d{2})/);
    $('sla-from').textContent = m ? `Abierta ${m[1]}/${m[2]} ${m[3]}:${m[4]}` : '';
    $('sla-when').title = `Siguiente SLA: ${h.sla}`;
    const paint = () => {
      const now = Date.now(), left = slaTs - now;
      const frac = total > 0 ? left / total : null;
      let state, text;
      if (paused) { state = 'pausa'; text = 'en pausa'; }
      else if (left <= 0) { state = 'vencido'; text = `vencido hace ${span(-left)}`; }
      else {
        state = left < HOUR || (frac !== null && frac < 0.15) ? 'urgente'
          : (frac !== null ? frac < 0.5 : left < 8 * HOUR) ? 'proximo' : 'plazo';
        text = `en ${span(left)}`;
      }
      block.dataset.sla = state;
      $('sla-left').textContent = text;
      $('sla-when').textContent = when(slaTs);
      const used = frac === null ? (left <= 0 ? 1 : 0) : Math.min(1, Math.max(0, 1 - frac));
      $('sla-fill').style.setProperty('--p', `${Math.round(used * 100)}%`);
    };
    paint();
    block.hidden = false;
    if (!paused) setInterval(paint, 60000);
  })();

  // ---------- cabecera: frase de resumen ----------
  (() => {
    const parts = [];
    // El estado va en su ficha junto al número; aquí solo la apertura y la prioridad.
    const since = longDay(h.created);
    let first = since ? `Abierta el ${since}` : '';
    if (h.priority) first += first ? `, prioridad ${h.priority.toLowerCase()}` : `Prioridad ${h.priority.toLowerCase()}`;
    if (first) parts.push(first + '.');
    if (teamSteps.length >= 2) {
      const n = teamKeys.length;
      const reopen = teamSteps.filter(s => s.reopened).length;
      const NUM = ['cero', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'];
      let s = `Ha pasado por ${NUM[n] || n} equipos`;
      if (reopen) s += ` y se reabrió ${reopen === 1 ? 'una vez' : `${NUM[reopen] || reopen} veces`}`;
      parts.push(s + '.');
    }
    $('lede').textContent = parts.join(' ');
  })();

  // ---------- metro ----------
  function rowSizes(n) {
    const rows = Math.max(1, Math.ceil(n / 7));
    const base = Math.floor(n / rows);
    const extra = n % rows;
    return Array.from({ length: rows }, (_, r) => base + (r < extra ? 1 : 0));
  }
  function renderMetro() {
    if (!teamSteps.length) return;
    $('metro-card').hidden = false;
    const box = $('metro');
    box.className = 'metro' + (Math.max(...rowSizes(teamSteps.length)) > 6 ? ' dense' : '');
    const durs = teamSteps.map((s, i) => (i < teamSteps.length - 1 ? toTs(teamSteps[i + 1].date) : endTs) - toTs(s.date));
    const longest = teamSteps.length > 1 ? durs.slice(0, -1).indexOf(Math.max(...durs.slice(0, -1))) : -1;
    const sizes = rowSizes(teamSteps.length);
    // Flecha de continuación (fuera de la vía): marca que la línea sigue en la fila siguiente.
    const arrow = cls => {
      const a = el('div', 'm-arrow ' + cls);
      a.innerHTML = '<svg viewBox="0 0 10 14" aria-hidden="true"><path d="M2 1.5L8 7L2 12.5"/></svg>';
      return a;
    };
    const durLabel = (k, left) => {
      const d = el('div', 'm-dur' + (k === longest ? ' long' : ''), fmtDur(Math.max(0, durs[k])));
      d.style.left = left;
      return d;
    };
    let i = 0;
    sizes.forEach((size, r) => {
      const row = el('div', 'metro-row');
      const hasIn = r > 0, hasOut = r < sizes.length - 1;
      const L = hasIn ? 9 : 7, R = hasOut ? 91 : 93;
      const pos = j => size === 1 ? 50 : L + j * ((R - L) / (size - 1));
      const start = i;
      for (let j = 0; j < size - 1; j++) {
        const first = j === 0, last = j === size - 2;
        const seg = el('div', 'm-seg' + (first ? ' first' : '') + (last ? ' last' : ''));
        seg.style.left = `calc(${pos(j)}% - ${first ? 6 : 0}px)`;
        seg.style.width = `calc(${pos(j + 1) - pos(j)}% + ${(first ? 6 : 0) + (last ? 6 : 0)}px)`;
        seg.style.background = teamColor(teamSteps[start + j].group);
        row.appendChild(seg);
        row.appendChild(durLabel(start + j, `${(pos(j) + pos(j + 1)) / 2}%`));
      }
      if (hasOut) {
        const a = arrow('out'); a.style.left = `calc(${pos(size - 1)}% + 22px)`;
        a.title = `Sigue en ${teamSteps[start + size].group} (${fmtDur(Math.max(0, durs[start + size - 1]), true)})`;
        row.appendChild(a);
      }
      if (hasIn) {
        const a = arrow('in'); a.style.left = `calc(${pos(0)}% - 32px)`;
        // El tiempo entre la última estación de la fila anterior y la primera de esta va en el tooltip.
        a.title = `Viene de ${teamSteps[start - 1].group} (${fmtDur(Math.max(0, durs[start - 1]), true)})`;
        row.appendChild(a);
      }
      for (let j = 0; j < size; j++, i++) {
        const s = teamSteps[i];
        const isNow = i === teamSteps.length - 1 && !closedNow;
        const st = el('div', 'm-st' + (isNow ? ' now' : ''));
        st.style.left = `${pos(j)}%`;
        // Ancho de la etiqueta según el hueco entre estaciones, para que los nombres no se toquen.
        const gap = size > 1 ? (R - L) / (size - 1) : 40;
        st.style.setProperty('--w', `min(200px, calc(${gap}% - 10px))`);
        st.appendChild(el('div', 'm-name', s.group));
        const dot = el('div', 'm-dot');
        if (s.closed || isNow) dot.style.background = teamColor(s.group);
        st.appendChild(dot);
        st.appendChild(el('div', 'm-date', dayMonth(s.date)));
        if (s.by) st.appendChild(el('div', 'm-by', s.by)).title = s.by;
        const tags = el('div', 'm-tags');
        if (s.reopened) tags.appendChild(el('span', 'm-tag', 'Reabierta'));
        if (s.closed) tags.appendChild(el('span', 'm-tag', /resuelt/i.test(s.closedAs) ? 'Resuelta aquí' : /cancel/i.test(s.closedAs) ? 'Cancelada aquí' : 'Cerrada aquí'));
        if (isNow) tags.appendChild(el('span', 'm-tag now', 'Está aquí'));
        if (tags.childNodes.length) st.appendChild(tags);
        row.appendChild(st);
      }
      box.appendChild(row);
    });
  }

  // ---------- conversación ----------
  const custNames = new Set((data.fields || []).filter(f => /^(cliente|contacto)$/i.test(f.label)).map(f => f.value.trim().toLowerCase()));
  const isCustomer = e => /cliente|client|customer/i.test(e.type || '') || custNames.has((e.author || '').trim().toLowerCase());

  function bubbleContent(target, text) {
    (text || '').trim().split(/\n{2,}/).forEach(par => {
      const i = soleMention(par);
      const pv = i >= 0 ? previewEl(i, 'lg') : null;
      if (pv) { const d = el('div'); d.appendChild(pv); target.appendChild(d); return; }
      const p = el('p'); richText(p, par.trim()); target.appendChild(p);
    });
  }

  function renderChat() {
    const withSystem = true; // los eventos automáticos se muestran siempre
    const chat = $('chat');
    chat.textContent = '';
    const add = node => { const li = el('li'); li.appendChild(node); chat.appendChild(li); };
    let prevTs = 0;
    const gapBefore = ts => {
      if (prevTs && ts && ts - prevTs >= GAP_MIN) {
        const g = el('div', 'gap'); g.appendChild(el('span', '', `${fmtDur(ts - prevTs, true)} sin actividad`)); add(g);
      }
      if (ts) prevTs = Math.max(prevTs, ts);
    };
    // La descripción es el primer mensaje del cliente.
    if ((data.description || '').trim()) {
      const ts = toTs(h.created);
      gapBefore(ts);
      const who = [...custNames][0] ? (data.fields || []).find(f => /^(cliente|contacto)$/i.test(f.label)).value : 'Cliente';
      // Si no hay más mensajes, la descripción ocupa todo el ancho (no tiene sentido como chat).
      const alone = !activity.some(e => !groupEvents.has(e) && (e.isNote || (e.attachments || []).length));
      const m = el('div', 'msg' + (alone ? ' full' : ''));
      m.appendChild(el('div', 'msg-meta', 'Descripción de la incidencia'));
      const b = el('div', 'bubble');
      b.style.setProperty('--sh', 'var(--pink)');
      b.appendChild(el('div', 'bubble-title', who));
      bubbleContent(b, data.description);
      if (h.created) b.appendChild(el('div', 'bubble-date', dayMonth(h.created)));
      m.append(b);
      add(m);
    }
    let lastHandoff = '';
    activity.forEach(e => {
      const ts = toTs(e.date);
      const group = groupEvents.get(e);
      const st = R_STATUS.exec(textOfEntry(e));
      const hasFiles = (e.attachments || []).length > 0;
      if (group) {
        if (group.toLowerCase() === lastHandoff) return; // "Asignado a X" y "El grupo ha cambiado a X" son el mismo cambio
        lastHandoff = group.toLowerCase();
        gapBefore(ts);
        const hnd = el('div', 'handoff');
        const pill = el('span');
        const sw = el('span', 'swatch'); sw.style.setProperty('--c', teamColor(group));
        pill.append(sw, `Pasa a ${group}`);
        pill.title = [dayMonth(e.date), e.author && `por ${e.author}`].filter(Boolean).join(', ');
        hnd.appendChild(pill);
        add(hnd);
        return;
      }
      if (!e.isNote && !hasFiles) {
        if (!withSystem && !st) return;
        let txt;
        if (st) txt = isClosedStatus(st[1]) ? `Marcada como ${st[1].trim().toLowerCase()}` : `Estado: ${st[1].trim()}`;
        else txt = [e.type, e.action, e.body].filter(Boolean).join(' ') || '(evento)';
        if (!withSystem && st && !isClosedStatus(st[1])) {
          // Sin eventos automáticos solo se muestran cierres y reaperturas.
          const prev = activity.slice(0, activity.indexOf(e)).reverse().find(x => R_STATUS.exec(textOfEntry(x)));
          const prevSt = prev && R_STATUS.exec(textOfEntry(prev));
          if (!(prevSt && isClosedStatus(prevSt[1]))) return;
          txt = 'Reabierta';
        }
        gapBefore(ts);
        add(Object.assign(el('div', 'event', `${txt}, ${dayMonth(e.date)}`)));
        return;
      }
      gapBefore(ts);
      const cust = isCustomer(e);
      const step = stepAt(ts);
      const m = el('div', 'msg' + (cust ? '' : ' r'));
      // Encima: tipo de comentario · equipo. Dentro: quién lo escribe, el mensaje y la fecha abajo a la derecha.
      const meta = el('div', 'msg-meta');
      const kind = e.type && !/^(agregado|nota)$/i.test(e.type.trim()) ? e.type.trim() : (cust ? 'Comunicación del cliente' : 'Nota');
      const team = cust ? '' : (step ? step.group : '');
      meta.appendChild(el('span', '', kind));
      if (e.access && !/p[uú]blic/i.test(e.access)) meta.appendChild(el('span', 'priv', e.access));
      const b = el('div', 'bubble');
      b.style.setProperty('--sh', cust ? 'var(--pink)' : (step ? teamColor(step.group) : 'var(--sky)'));
      // Equipo en negrita y después la persona («Run The Business · Jorge González»); el cliente, solo su nombre.
      const who = el('div', 'bubble-title', team || e.author || 'Sistema');
      if (team) who.appendChild(el('span', 'bubble-person', ` · ${e.author || 'Sistema'}`));
      b.appendChild(who);
      const generic = hasFiles && isGenericBody(e.body, e.attachments.map(x => x.name));
      if (e.body && !generic) bubbleContent(b, e.body);
      if (hasFiles) {
        const thumbs = el('div', 'thumbs');
        const files = el('div', 'file-chips');
        e.attachments.forEach(at => {
          const idx = attachments.findIndex(x => x.entry === e && x.slot === at.slot);
          const pv = idx >= 0 ? previewEl(idx, 'sm') : null;
          if (pv) { thumbs.appendChild(pv); return; }
          const chip = el('button', 'chip');
          chip.type = 'button';
          chip.innerHTML = ICON.clip;
          chip.append(at.name);
          chip.addEventListener('click', () => idx >= 0 && openModal(idx));
          files.appendChild(chip);
        });
        if (thumbs.childNodes.length) b.appendChild(thumbs);
        if (files.childNodes.length) b.appendChild(files);
      }
      if (e.date) b.appendChild(el('div', 'bubble-date', dayMonth(e.date)));
      m.append(meta, b);
      add(m);
    });
  }

  // ---------- lateral ----------
  function renderTime() {
    const total = Math.max(0, endTs - startTs);
    $('time-total').textContent = startTs ? fmtDur(total) : '—';
    // Tiempo sin actividad: suma de huecos de más de 2 h entre entradas.
    const stamps = [startTs, ...activity.map(e => toTs(e.date)), endTs].filter(Boolean).sort((a, b) => a - b);
    let idle = 0;
    for (let k = 1; k < stamps.length; k++) { const d = stamps[k] - stamps[k - 1]; if (d >= GAP_MIN) idle += d; }
    const note = $('time-note');
    note.textContent = '';
    note.append(closedNow ? 'hasta cerrarse, y ' : 'abierta, y ', el('strong', '', fmtDur(idle)), ' sin actividad');
    if (teamSteps.length) {
      const per = new Map();
      teamSteps.forEach((s, i) => {
        const d = Math.max(0, (i < teamSteps.length - 1 ? toTs(teamSteps[i + 1].date) : endTs) - toTs(s.date));
        per.set(s.group, (per.get(s.group) || 0) + d);
      });
      const sum = [...per.values()].reduce((a, b) => a + b, 0) || 1;
      const bar = $('time-bar');
      bar.hidden = false;
      bar.textContent = '';
      $('time-legend').textContent = '';
      per.forEach((d, g) => {
        const s = el('span'); s.style.setProperty('--c', teamColor(g)); s.style.width = `${(d / sum) * 100}%`; s.title = `${g}: ${fmtDur(d, true)}`;
        bar.appendChild(s);
        const row = el('div');
        const sw = el('span', 'sw'); sw.style.setProperty('--c', teamColor(g));
        row.append(sw, el('span', 'nm', g), el('span', 'du', fmtDur(d)));
        $('time-legend').appendChild(row);
      });
    }
  }

  function renderFiles() {
    if (!attachments.length) return;
    $('files-card').hidden = false;
    const failed = attachments.filter(a => a.error);
    if (failed.length) {
      $('att-notice').hidden = false;
      $('att-notice').textContent = `No se pudieron cargar ${failed.length} adjunto(s); se muestra la miniatura cuando existe.`;
    }
    const grid = $('files');
    attachments.forEach((a, i) => {
      const f = el('div', 'file');
      const pv = previewEl(i, 'sm');
      if (pv) f.appendChild(pv);
      else {
        const t = el('button', 'file-tile');
        t.type = 'button';
        t.innerHTML = ICON.file;
        t.append((a.name.split('.').pop() || '').toUpperCase().slice(0, 5));
        t.title = a.url ? `Abrir ${a.name}` : a.name;
        t.addEventListener('click', () => openModal(i));
        f.appendChild(t);
      }
      const info = el('button', 'info-btn', 'i');
      info.type = 'button';
      info.title = '¿De dónde sale este archivo?';
      info.setAttribute('aria-label', `Origen de ${a.name}`);
      info.addEventListener('click', ev => { ev.stopPropagation(); showOrigin(a, info); });
      f.appendChild(info);
      f.appendChild(el('div', 'file-name', a.name)).title = a.name;
      grid.appendChild(f);
    });
  }

  function renderFields() {
    const withFields = true; // los datos de la ficha van siempre
    const fields = data.fields || [];
    const isRes = f => /^nota de resoluci/i.test(f.label);
    const res = [...new Set(fields.filter(isRes).map(f => f.value.trim()))];
    $('res-card').hidden = !res.length;
    $('resolution').textContent = res.join('\n\n');
    const rest = fields.filter(f => !isRes(f));
    $('fields-card').hidden = !withFields || (!rest.length && $('source').hidden);
    const dl = $('fields');
    dl.textContent = '';
    rest.forEach(f => dl.append(el('dt', '', f.label), el('dd', '', f.value)));
  }

  function renderSummary() {
    const sm = data.summary;
    if (!sm || !sm.markdown) return;
    $('summary-card').hidden = false;
    $('summary-meta').textContent = ['Generado', sm.date && `el ${dayMonth(sm.date)}`, sm.by && `por ${sm.by}`].filter(Boolean).join(' ');
    renderMiniMarkdown($('summary'), sm.markdown);
  }

  let mode = 'view';
  function render() {
    renderChat();
    renderFields();
    $('md').textContent = buildText();
    $('view').hidden = mode !== 'view';
    $('md').hidden = mode !== 'md';
    $('mode-view').setAttribute('aria-pressed', String(mode === 'view'));
    $('mode-md').setAttribute('aria-pressed', String(mode === 'md'));
    // En la vista Markdown el bloque es toda la información de la incidencia, y se puede copiar.
    $('main-title').textContent = mode === 'md' ? 'Información' : 'Conversación';
    $('copy-md').hidden = mode !== 'md';
  }
  // Al cambiar entre Vista y Markdown, el bloque nuevo entra con una animación corta.
  const switchMode = m => {
    if (m === mode) return;
    mode = m; render();
    const shown = $(m === 'md' ? 'md' : 'view');
    shown.classList.remove('mode-in'); void shown.offsetWidth; shown.classList.add('mode-in');
  };
  $('mode-view').onclick = () => switchMode('view');
  $('mode-md').onclick = () => switchMode('md');
  renderMetro();
  renderSummary();
  renderTime();
  renderFiles();
  render();
  if (embedded) {
    // Avisa a SmartIT de que el visor ya está pintado (para mostrarlo con la animación).
    requestAnimationFrame(() => parent.postMessage({ sie: 'viewer-ready' }, '*'));
    // Esc vuelve a SmartIT, salvo que haya abierta una imagen a pantalla completa, el recuadro ⓘ o los ajustes.
    document.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape') return;
      const modalOpen = !$('modal').hidden;
      const popOpen = !pop.hidden;
      const menuOpen = !$('opts-menu').hidden || !$('copy-menu').hidden || !$('help').hidden || !$('settings-modal').hidden || !$('del-modal').hidden;
      if (!modalOpen && !popOpen && !menuOpen && !(document.activeElement && document.activeElement.id === 'tag-input' && !$('tag-sugg').hidden)) {
        if (backLabel) goBack(); else parent.postMessage({ sie: 'viewer-close' }, '*');
      }
    }, true);
  }

  // ---------- volver arriba ----------
  (() => {
    const btn = $('to-top');
    btn.hidden = false; // se muestra/oculta con la clase .show para poder animarlo
    // Referencia: la parte de arriba de la Ficha; si no está, la última tarjeta visible del lateral.
    const anchor = () => [$('fields-card'), $('res-card'), $('files-card'), $('time-card')].find(n => n && !n.hidden);
    let shown = false, ticking = false;
    const check = () => {
      ticking = false;
      const a = anchor();
      const show = a ? a.getBoundingClientRect().top < 0 : window.scrollY > 600;
      if (show !== shown) { shown = show; btn.classList.toggle('show', show); btn.tabIndex = show ? 0 : -1; }
    };
    window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(check); } }, { passive: true });
    window.addEventListener('resize', check);
    btn.tabIndex = -1;
    btn.addEventListener('click', () => {
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      btn.classList.remove('go'); void btn.offsetWidth; btn.classList.add('go');
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    });
    check();
  })();

  // ---------- «Copiar prompt» y «Copiar Markdown» ----------
  // Guardada: copia el prompt con las rutas de la carpeta. Sin guardar: copia el Markdown (sin imágenes).
  // Finalizada (resuelta, cerrada, cancelada…): primero se elige entre Documentar e Investigar.
  const copyBtn = $('copy'), copyMenu = $('copy-menu');
  // Guardada y al día (o guardándose): el prompt puede apuntar a la carpeta.
  const isSaved = () => !!saveState.savedAt && sync.state !== 'error' && sync.state !== 'off';
  function flashCopied() {
    morphButton(copyBtn, $('copy-label'), '¡Copiado!', 'ok');
    clearTimeout(copyBtn._resetT);
    copyBtn._resetT = setTimeout(() => morphButton(copyBtn, $('copy-label'), 'Copiar prompt'), 1800);
  }
  async function copyMarkdown(fromPrompt) {
    try { await navigator.clipboard.writeText(buildText()); } catch (_) { toast('No se pudo copiar al portapapeles', { error: true }); return; }
    if (fromPrompt) flashCopied();
    if (fromPrompt) { toast(`Incidencia copiada en Markdown (sin imágenes) para pegarla en el agente.\n${notSavedText()}`, { ms: 8000 }); return; }
    const what = 'Markdown copiado al portapapeles';
    toast(attachments.length ? `${what}\nAviso: las imágenes no se copian (están en la carpeta cuando la incidencia se guarda).` : what, { ms: attachments.length ? 5000 : 2600, bottom: !fromPrompt });
  }
  // Mientras se guarda un cambio, el agente podría leer la versión anterior durante unos segundos.
  function staleNote() {
    if (sync.state === 'saving') return 'Aviso: aún se está guardando el último cambio; si el agente no lo ve, espera unos segundos.';
    return '';
  }
  async function copyRoutePrompt(doc) {
    const { agentPath = '', promptTemplate = '', promptDocTemplate = '' } = await chrome.storage.local.get(['agentPath', 'promptTemplate', 'promptDocTemplate']).catch(() => ({}));
    const text = SieCarpeta.prompt({ agentPath, folderName: saveState.folderName, folder: saveState.folder || fileSafe(h.number || 'incidencia'),
      number: h.number, summary: h.summary, template: doc ? promptDocTemplate : promptTemplate, doc });
    try { await navigator.clipboard.writeText(text); } catch (_) { toast('No se pudo copiar al portapapeles', { error: true }); return; }
    flashCopied();
    const note = staleNote();
    toast(`${doc ? 'Prompt para documentar' : 'Prompt'} listo para pegar en el agente (${PASTE}).${note ? '\n' + note : ''}`, { ms: note ? 7000 : 3200, error: false });
  }
  // Sin guardar (se eligió «Ahora no» o falló el guardado), el agente no tendría carpeta: se explica qué hacer.
  const notSavedText = () => sync.reason === 'excluded'
    ? 'Esta incidencia no se guarda porque la eliminaste de tu carpeta. Pulsa el icono de guardado, a la izquierda de «Opciones», para volver a guardarla.'
    : noSave || sync.state === 'off'
    ? 'Esta incidencia no se ha guardado (elegiste «Ahora no»). Pulsa el icono de guardado, a la izquierda de «Opciones», para elegir la carpeta y guardarla.'
    : 'No se pudo guardar la incidencia. Pulsa el icono de guardado, a la izquierda de «Opciones», para reintentarlo.';
  function copyDoc() {
    if (!isSaved()) { toast('Para documentarla tiene que estar guardada. ' + notSavedText(), { error: true, ms: 7000 }); return; }
    copyRoutePrompt(true);
  }
  async function copyInvestigate() {
    if (isSaved()) return copyRoutePrompt(false);
    await copyMarkdown(true);
  }
  const setCopyMenu = open => { copyMenu.hidden = !open; copyBtn.setAttribute('aria-expanded', String(open)); };
  // Textos de ayuda según el caso, para que digan siempre qué se va a copiar.
  function updateCopyTitles() {
    const saved = isSaved();
    if (closedNow) {
      copyBtn.setAttribute('aria-haspopup', 'menu');
      copyBtn.title = 'Elige qué prompt copiar: Documentar o Investigar';
    } else {
      copyBtn.removeAttribute('aria-haspopup');
      copyBtn.title = saved ? 'Copia un prompt con la ruta de la incidencia guardada y sus adjuntos'
        : 'Copia la incidencia en Markdown para pegarla en el agente (sin imágenes: no está guardada)';
    }
    $('copy-doc-sub').textContent = saved ? 'Ya está finalizada: dejarla bien documentada' : 'Tiene que estar guardada (icono de guardado)';
    $('copy-doc').title = saved ? 'Copia un prompt para documentar la incidencia guardada' : 'Hay que guardarla antes de documentarla';
    $('copy-inv').title = saved ? 'Copia un prompt con la ruta de la incidencia guardada' : 'Copia la incidencia en Markdown (sin imágenes)';
  }
  copyBtn.addEventListener('click', ev => {
    if (closedNow) {
      ev.stopPropagation();
      setCopyMenu(copyMenu.hidden);
      if (!copyMenu.hidden) { hideToast(); $('copy-doc').focus(); } // el aviso taparía el menú
      return;
    }
    copyInvestigate();
  });
  $('copy-doc').addEventListener('click', () => { setCopyMenu(false); copyDoc(); });
  $('copy-inv').addEventListener('click', () => { setCopyMenu(false); copyInvestigate(); });
  document.addEventListener('click', ev => { if (!copyMenu.hidden && !ev.target.closest('.copy-wrap')) setCopyMenu(false); });
  copyMenu.addEventListener('keydown', ev => {
    const items = [...copyMenu.querySelectorAll('.opt-item')];
    const i = items.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !copyMenu.hidden) { ev.stopPropagation(); setCopyMenu(false); copyBtn.focus(); } }, true);
  $('copy-md').addEventListener('click', () => copyMarkdown(false));


  // ---------- etiquetas ----------
  // Se guardan solas en clasificacion.md (guardado automático). Mientras, se recuerdan aquí.
  // loaded: ya se leyeron las guardadas en la carpeta, así que la lista del visor manda al guardar.
  const tagKey = 'tags_' + (h.number || key);
  // Color pastel fijo por etiqueta (el mismo en todas las incidencias): se elige con un hash del nombre.
  const TAG_COLORS = ['#F7C6D9', '#FBD3C0', '#FDE7A9', '#D6EDB5', '#BFE6D6', '#BFE0F2', '#CFD5FA', '#DCCDF6', '#F3CDEB', '#E6DCCB'];
  // Cada etiqueta nueva recibe el primer color libre; cuando ya se han usado todos, el menos usado.
  // La asignación se recuerda (tagColors), así una etiqueta tiene siempre el mismo color.
  const tagColorMap = {};
  let tagColorsLoaded = false;
  const tagColorsReady = chrome.storage.local.get('tagColors')
    .then(r => { Object.assign(tagColorMap, r.tagColors || {}); }).catch(() => {})
    .finally(() => { tagColorsLoaded = true; });
  let tagColorSaveT;
  function tagColor(t) {
    if (!tagColorsLoaded) return 'var(--card)'; // un instante, hasta leer los colores ya asignados
    if (!(t in tagColorMap)) {
      const used = new Array(TAG_COLORS.length).fill(0);
      Object.values(tagColorMap).forEach(i => { if (used[i] != null) used[i]++; });
      const min = Math.min(...used);
      tagColorMap[t] = used.indexOf(min);
      clearTimeout(tagColorSaveT);
      tagColorSaveT = setTimeout(() => chrome.storage.local.set({ tagColors: tagColorMap }).catch(() => {}), 200);
    }
    return TAG_COLORS[tagColorMap[t] % TAG_COLORS.length];
  }
  function renderTags() {
    const list = $('tag-list');
    list.textContent = '';
    tagState.tags.forEach(t => {
      const chip = el('span', 'tag', t);
      chip.style.setProperty('--tc', tagColor(t));
      const x = el('button', '', '×');
      x.type = 'button';
      x.title = `Quitar «${t}»`;
      x.setAttribute('aria-label', `Quitar la etiqueta ${t}`);
      x.onclick = () => { setTags(tagState.tags.filter(y => y !== t)); $('tag-input').focus(); };
      chip.appendChild(x);
      list.appendChild(chip);
    });
    if (!$('tag-sugg').hidden) renderSugg();
    $('md').textContent = buildText();
  }
  // Estado del guardado automático (icono a la izquierda de «Opciones») y de la documentación externa.
  const saveState = { savedAt: '', dirty: false, doc: null, folderName: '', folder: '' };
  const sync = { state: noSave ? 'off' : 'idle', reason: '', at: 0, error: '' };
  const ago = t => {
    const m = Math.round((Date.now() - t) / 60000), d = new Date(t), hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (m < 1) return 'ahora mismo';
    if (m < 60) return m === 1 ? 'hace 1 min' : `hace ${m} min`;
    return new Date().toDateString() === d.toDateString() ? `a las ${hm}` : `el ${d.getDate()} ${MON[d.getMonth()]}, ${hm}`;
  };
  function renderSync() {
    const b = $('sync');
    b.dataset.state = sync.state;
    const where = `${saveState.folderName || 'tu carpeta'}/${saveState.folder || fileSafe(h.number || 'incidencia')}`;
    const label = {
      idle: 'Guardado automático',
      saving: 'Guardando en tu carpeta…',
      ok: `Guardada en ${where} ${ago(sync.at)}`,
      error: sync.reason === 'no-folder' ? 'No hay carpeta elegida · pulsa para elegirla'
        : sync.reason === 'permission' ? 'Falta el permiso de la carpeta · pulsa para darlo'
          : `No se pudo guardar${sync.error ? ': ' + sync.error : ''} · pulsa para reintentar`,
      off: sync.reason === 'excluded' ? 'No se guarda (la eliminaste de tu carpeta) · pulsa para volver a guardarla'
        : 'No se guarda (elegiste «Ahora no») · pulsa para elegir la carpeta y guardarla'
    }[sync.state];
    // «Eliminar de la carpeta» solo cuando está guardada (y no mientras se guarda).
    const del = $('opt-delete');
    del.hidden = !(saveState.savedAt && sync.state !== 'off');
    del.disabled = sync.state === 'saving';
    b.title = label; b.setAttribute('aria-label', label);
    // Solo se puede pulsar cuando hay que actuar: reintentar tras un error o guardar tras «Ahora no».
    const actionable = sync.state === 'error' || sync.state === 'off';
    if (actionable) b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true');
    b.tabIndex = actionable ? 0 : -1;
    $('save-status').textContent = sync.state === 'ok' ? `Guardada en ${where}` : sync.state === 'error' ? label : '';
  }
  setInterval(() => { if (sync.state === 'ok') renderSync(); }, 30000); // «hace N min» al día
  function renderSaveStatus() {
    renderSync();
    updateCopyTitles();
    // Documentación externa (wiki, etc.), si el equipo la registra en clasificacion.md.
    const d = saveState.doc, ds = $('doc-status');
    ds.textContent = '';
    ds.className = 'doc-status';
    if (!d || (!d.url && (!d.estado || d.estado === 'pendiente' || d.estado === 'no-necesaria'))) {
      if (d && d.estado === 'no-necesaria') { ds.textContent = 'No requiere documentación'; ds.hidden = false; }
      else ds.hidden = true;
      return;
    }
    ds.hidden = false;
    const done = d.estado === 'documentada';
    ds.classList.add(done ? 'done' : 'partial');
    const fecha = /^\d{4}-\d{2}-\d{2}/.test(d.fecha) ? (() => { const [y, m, dd] = d.fecha.split('-'); return `${+dd} ${MON[+m - 1]}`; })() : d.fecha;
    ds.append(done ? `Documentada${fecha ? ' el ' + fecha : ''}` : 'Documentación en curso');
    if (d.url) {
      const a = el('a', 'u', done ? 'Ver documentación' : 'Ver borrador');
      a.href = d.url; a.target = '_blank'; a.rel = 'noopener';
      ds.append(' · ', a);
    }
  }
  function setTags(tags, { silent } = {}) {
    tagState.tags = [...new Set(tags.map(SieCarpeta.normTag).filter(Boolean))];
    renderTags();
    refreshRelated({ flash: !silent });
    if (!silent) {
      chrome.storage.local.set({ [tagKey]: tagState.tags });
      scheduleTagSync();
    }
  }
  const addFromInput = () => {
    const v = $('tag-input').value;
    if (!v.trim()) return;
    setTags([...tagState.tags, ...v.split(',')]);
    $('tag-input').value = '';
  };
  // ---------- sugerencias de etiquetas (lista propia, con el estilo del visor) ----------
  const tagInput = $('tag-input'), sugg = $('tag-sugg');
  let suggItems = [], suggActive = -1;
  const normT = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  function renderSugg() {
    const q = normT(tagInput.value);
    const pool = tagState.known.filter(t => !tagState.tags.includes(t));
    const starts = pool.filter(t => normT(t).startsWith(q)), inside = pool.filter(t => !normT(t).startsWith(q) && normT(t).includes(q));
    suggItems = [...starts, ...inside].slice(0, 8).map(t => ({ tag: t }));
    const typed = tagInput.value.trim();
    const newTag = typed && SieCarpeta.normTag(typed.split(",")[0]);
    if (newTag && !tagState.known.includes(newTag) && !tagState.tags.includes(newTag)) suggItems.push({ tag: newTag, create: true });
    sugg.textContent = '';
    if (!suggItems.length) { closeSugg(); return; }
    if (suggActive >= suggItems.length) suggActive = suggItems.length - 1;
    suggItems.forEach((it, i) => {
      const li = el('li', 'tag-opt' + (it.create ? ' create' : '') + (i === suggActive ? ' on' : ''));
      li.id = 'tag-opt-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === suggActive));
      if (it.create) li.append(el('span', 'tag-opt-plus', '+'), document.createTextNode('Crear «' + it.tag + '»'));
      else { const dot = el('span', 'tag-opt-dot'); dot.style.background = tagColor(it.tag); li.append(dot, document.createTextNode(it.tag)); }
      li.addEventListener('mousedown', ev => ev.preventDefault()); // que no se pierda el foco del campo
      li.addEventListener('click', () => pickSugg(i));
      sugg.appendChild(li);
    });
    sugg.hidden = false;
    tagInput.setAttribute('aria-expanded', 'true');
    if (suggActive >= 0) tagInput.setAttribute('aria-activedescendant', 'tag-opt-' + suggActive); else tagInput.removeAttribute('aria-activedescendant');
  }
  function closeSugg() {
    sugg.hidden = true; suggActive = -1;
    tagInput.setAttribute('aria-expanded', 'false');
    tagInput.removeAttribute('aria-activedescendant');
  }
  function pickSugg(i) {
    const it = suggItems[i];
    if (!it) return;
    tagInput.value = '';
    setTags([...tagState.tags, it.tag]);
    suggActive = -1;
    renderSugg();
    tagInput.focus();
  }
  tagInput.addEventListener('keydown', ev => {
    const open = !sugg.hidden && suggItems.length;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); if (!open) { renderSugg(); return; } suggActive = (suggActive + 1) % suggItems.length; renderSugg(); }
    else if (ev.key === 'ArrowUp' && open) { ev.preventDefault(); suggActive = suggActive <= 0 ? suggItems.length - 1 : suggActive - 1; renderSugg(); }
    else if (ev.key === 'Escape' && open) { ev.preventDefault(); ev.stopPropagation(); closeSugg(); }
    else if (ev.key === 'Enter' || ev.key === ',') {
      ev.preventDefault();
      if (open && suggActive >= 0 && ev.key === 'Enter') pickSugg(suggActive);
      else { addFromInput(); suggActive = -1; renderSugg(); }
    }
    else if (ev.key === 'Backspace' && !ev.target.value && tagState.tags.length) setTags(tagState.tags.slice(0, -1));
  });
  tagInput.addEventListener('input', () => { suggActive = tagInput.value.trim() ? 0 : -1; renderSugg(); });
  tagInput.addEventListener('focus', () => renderSugg());
  tagInput.addEventListener('blur', () => { closeSugg(); addFromInput(); });
  const tagsReady = (async () => {
    try { const c = await chrome.storage.local.get(tagKey); if (Array.isArray(c[tagKey])) setTags(c[tagKey], { silent: true }); } catch (_) {}
    try {
      const r = await chrome.runtime.sendMessage({ type: 'tags-info', folder: fileSafe(h.number || 'incidencia') });
      if (r && r.ok) {
        tagState.known = r.known || [];
        if (r.current) setTags(r.current, { silent: true }); // lo guardado en la carpeta manda
        tagState.loaded = r.current != null; // si ya estaba guardada, sus etiquetas mandan
        if (r.savedAt) { saveState.savedAt = r.savedAt; saveState.folder = fileSafe(h.number || 'incidencia'); }
        saveState.doc = r.doc || null;
        renderSaveStatus();
        renderTags();
      }
    } catch (_) { /* sin carpeta: se suman al guardar */ }
  })();
  renderTags();
  updateCopyTitles();
  tagColorsReady.then(renderTags); // con los colores ya asignados antes
  refreshRelated();

  // ---------- incidencias relacionadas (fase 3) ----------
  // Se calculan con el índice de la carpeta; se recalculan al cambiar las etiquetas y al guardar.
  // Devuelve una promesa con el número de relacionadas.
  // flash: resalta la tarjeta si los resultados han cambiado (al guardar o al tocar etiquetas).
  var relatedT, relatedWaiters, relatedSig; // var: refreshRelated() se puede llamar antes de llegar a esta línea
  function refreshRelated({ flash } = {}) {
    clearTimeout(relatedT);
    const p = new Promise(res => (relatedWaiters = relatedWaiters || []).push(res));
    relatedT = setTimeout(async () => {
      const waiters = relatedWaiters || []; relatedWaiters = [];
      const done = n => waiters.forEach(w => w(n));
      let r;
      try { r = await chrome.runtime.sendMessage({ type: 'related', current: { folder: fileSafe(h.number || 'incidencia'), frontmatter: frontmatter(), tags: tagState.tags } }); } catch (_) { return done(0); }
      const card = $('related-card'), list = $('related');
      list.textContent = '';
      card.hidden = false;
      card.classList.remove('expanded');
      $('related-more').hidden = true;
      $('related-note').hidden = true;
      const sig = r && r.ok ? (r.items || []).map(x => x.incidencia).join(',') : '';
      if (flash && relatedSig != null && sig && sig !== relatedSig) { card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash'); }
      relatedSig = sig;
      // Sin resultados se explica por qué, para que se sepa dónde aparecerán.
      const empty = text => { const li = el('li', 'rel-empty', text); list.appendChild(li); };
      if (!r || !r.ok) {
        if (r && r.reason === 'permission') empty('Falta el permiso de la carpeta: pulsa el icono de guardado para darlo y aquí aparecerán las incidencias parecidas.');
        else empty('Aparecerán aquí las incidencias parecidas de tu carpeta: cada incidencia que abres se guarda en ella.');
        return done(0);
      }
      if (!r.items || !r.items.length) {
        empty(r.total > 1
          ? `Ninguna parecida entre las ${r.total} incidencias guardadas. Añade etiquetas para encontrarlas mejor.`
          : 'Todavía no hay otras incidencias guardadas en tu carpeta.');
        return done(0);
      }
      r.items.forEach((it, idx) => {
        const li = el('li', idx >= 3 ? 'extra' : '');
        const head = el('div', 'rel-head');
        const num = el('span', 'rel-num', it.incidencia);
        head.appendChild(num);
        if (it.estado) head.appendChild(el('span', 'rel-state' + (isClosedStatus(it.estado) ? ' done' : ''), it.estado));
        li.appendChild(head);
        li.appendChild(el('div', 'rel-title', it.titulo || '(sin título)'));
        if (it.shared.length) {
          const tg = el('div', 'rel-tags');
          it.shared.forEach(t => { const c = el('span', 'tag', t); c.style.setProperty('--tc', tagColor(t)); tg.appendChild(c); });
          li.appendChild(tg);
        }
        if (it.reasons.length) li.appendChild(el('div', 'rel-why', it.reasons.join(' · ').replace(/^./, m => m.toUpperCase())));
        // Al pasar el ratón, de dónde salen sus puntos.
        if (it.why) li.title = 'Por qué aparece: ' + it.why;
        const sol = [it.causa && ['Causa', it.causa], it.solucion && ['Solución', it.solucion]].filter(Boolean);
        if (sol.length) {
          const p = el('div', 'rel-sol');
          sol.forEach(([k, v], i) => { if (i) p.append(' '); p.append(el('strong', '', k + ': '), v); });
          li.appendChild(p);
          requestAnimationFrame(() => {
            if (p.scrollHeight > p.clientHeight + 2) {
              const more = el('button', 'rel-more', 'Ver más');
              more.type = 'button';
              more.onclick = () => { const o = p.classList.toggle('open'); more.textContent = o ? 'Ver menos' : 'Ver más'; };
              li.appendChild(more);
            }
          });
        } else if (it.equipo) li.appendChild(el('div', 'rel-why', `Equipo: ${it.equipo}. Sin solución anotada todavía.`));
        if (it.documentacion_url) { const a = el('a', 'rel-more rel-conf', 'Ver documentación'); a.href = it.documentacion_url; a.target = '_blank'; a.rel = 'noopener'; li.appendChild(a); }
        // Abrirla: en SmartIT (pestaña nueva) o aquí mismo, con la flecha para volver a esta.
        const acts = el('div', 'rel-actions');
        if (it.url) { const a = el('a', 'rel-act', 'SmartIT ↗'); a.href = it.url; a.target = '_blank'; a.rel = 'noopener'; a.title = 'Abrir en SmartIT en una pestaña nueva'; acts.appendChild(a); }
        const here = el('button', 'rel-act', 'Ver aquí');
        here.type = 'button';
        if (it.visor) { here.title = 'Abrir aquí la versión guardada; con la flecha vuelves a esta'; here.onclick = () => openSaved(it.carpeta); }
        else { here.disabled = true; here.title = 'No tiene los datos para el visor: ábrela una vez en SmartIT para poder verla aquí'; }
        acts.appendChild(here);
        li.appendChild(acts);
        list.appendChild(li);
      });
      // Solo las 3 más parecidas a la vista; el resto, al pulsar «Ver N más» (con scroll propio).
      const extra = r.items.length - 3;
      if (extra > 0) {
        const more = $('related-more');
        more.hidden = false;
        more.textContent = `Ver ${extra} más`;
        more.onclick = () => { const o = card.classList.toggle('expanded'); more.textContent = o ? 'Ver menos' : `Ver ${extra} más`; };
      }
      if (r.more > 0) { $('related-note').hidden = false; $('related-note').textContent = `Hay ${r.more} parecidas más: el agente puede buscarlas en indice.md.`; }
      done(r.items.length);
    }, 250);
    return p;
  }

  // ---------- guardar en la carpeta elegida (markdown + adjuntos) ----------
  function fileSafe(n) { return n.normalize('NFC').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'archivo'; }
  function filesToSave() {
    const folder = fileSafe(h.number || 'incidencia');
    const paths = new Map();
    const used = new Set();
    const files = [];
    attachments.forEach((a, i) => {
      if (!a.dataUrl) return;
      let name = fileSafe(a.name);
      if (used.has(name.toLowerCase())) name = `${i + 1}_${name}`;
      used.add(name.toLowerCase());
      paths.set(a, `adjuntos/${name}`);
      files.push({ path: `adjuntos/${name}`, dataUrl: a.dataUrl });
    });
    files.unshift({ path: 'incidencia.md', text: buildText(paths) });
    // Datos con los que se pinta el visor, para poder abrirla desde «Ver guardadas» o Relacionadas sin
    // pasar por SmartIT. Las imágenes no van dentro: se apunta a su archivo en adjuntos/.
    const pathOf = new Map();
    attachments.forEach(a => { if (paths.has(a)) pathOf.set(a.orig, paths.get(a)); });
    const datos = { ...data, activity: (data.activity || []).map(e => ({ ...e, attachments: (e.attachments || []).map(a => {
      const { dataUrl, ...rest } = a;
      return pathOf.has(a) ? { ...rest, file: pathOf.get(a) } : rest;
    }) })) };
    delete datos.saved;
    files.push({ path: 'datos.json', text: JSON.stringify(datos) });
    return { folder, files, meta: { frontmatter: frontmatter(), tags: tagState.tags, tagsLoaded: tagState.loaded } };
  }

  const nowStamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  // Datos de la incidencia para el bloque inicial de incidencia.md (y el índice de la carpeta).
  function frontmatter() {
    const f = re => { const x = (data.fields || []).find(y => re.test(y.label)); return x ? x.value.trim() : ''; };
    const last = teamSteps[teamSteps.length - 1];
    const resolver = [...teamSteps].reverse().find(s => s.closed);
    return {
      incidencia: h.number || '', titulo: h.summary || '', estado: h.status || '', prioridad: h.priority || '',
      servicio: f(/^servicio$/i), activo: f(/^activo afectado/i),
      categoria_operacional: f(/^categor[ií]a operacional/i), categoria_producto: f(/^categor[ií]a de producto$/i),
      categoria_resolucion: f(/^categor[ií]a de resoluci[oó]n$/i),
      equipo_actual: (last && last.group) || f(/^grupo de soporte/i),
      equipo_resolutor: closedNow && resolver ? resolver.group : '',
      equipos: [...new Set(teamSteps.map(s => s.group))],
      reaperturas: String(teamSteps.filter(s => s.reopened).length || 0),
      abierta: h.created || '', tiempo_total: startTs ? fmtDur(Math.max(0, endTs - startTs)) : '',
      resolucion: f(/^nota de resoluci/i), url: data.sourceUrl || '', guardada: nowStamp()
    };
  }

  let toastTimer;
  function toast(text, { action, onAction, error, ms = 2200, bottom = false } = {}) {
    $('toast-text').textContent = text;
    $('toast').classList.toggle('bottom', !!bottom); // abajo y centrado (solo «Copiar Markdown»)
    $('toast').classList.toggle('err', !!error);
    $('toast-ico-path').setAttribute('d', error ? 'M12 7v6M12 17v.5' : 'M5 12.5l4.5 4.5L19 7.5');
    const btn = $('toast-action');
    btn.hidden = !action;
    btn.textContent = action || '';
    btn.onclick = onAction ? async () => { await onAction(); } : null;
    const t = $('toast');
    clearTimeout(toastTimer);
    // Se vuelve a lanzar la animación de entrada en cada aviso.
    t.classList.remove('out'); t.hidden = true; void t.offsetWidth; t.hidden = false;
    toastTimer = setTimeout(hideToast, action ? Math.max(ms, 9000) : ms);
  }
  // Oculta el aviso que se esté mostrando (con su animación de salida).
  function hideToast() {
    const t = $('toast');
    clearTimeout(toastTimer);
    if (t.hidden || t.classList.contains('out')) return;
    t.classList.add('out');
    toastTimer = setTimeout(() => { t.hidden = true; t.classList.remove('out'); }, 220);
  }
  $('toast-close').addEventListener('click', hideToast);

  const PASTE = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
  // Tras guardar, las etiquetas del visor ya son las de la carpeta (incluidas las que añadió el agente).
  function afterSave(r) {
    tagState.loaded = true;
    if (Array.isArray(r.tags)) { tagState.tags = [...new Set(r.tags)]; syncedTags = tagState.tags.slice(); renderTags(); }
    chrome.storage.local.set({ [tagKey]: tagState.tags });
    saveState.savedAt = nowStamp();
    if (r.folderName) saveState.folderName = r.folderName;
    if (r.folder) saveState.folder = r.folder;
    if ('doc' in r) saveState.doc = r.doc || null;
    sync.at = Date.now();
    renderSaveStatus();
    return refreshRelated(); // el índice ya está al día: se buscan las relacionadas
  }

  // ---------- transición suave de los botones (texto, ancho e icono) ----------
  const BTN_ICON = {
    busy: '<circle cx="12" cy="12" r="8" stroke-opacity=".25"/><path d="M12 4a8 8 0 0 1 8 8"/>',
    ok: '<path class="draw" d="M5 12.5l4.5 4.5L19 7.5"/>',
    err: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.5"/>'
  };
  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function morphButton(btn, label, text, state) {
    const ico = btn.querySelector('svg.ico');
    if (!btn.dataset.icon) btn.dataset.icon = ico.innerHTML;
    const from = btn.getBoundingClientRect().width;
    label.textContent = text;
    ico.innerHTML = state ? BTN_ICON[state] : btn.dataset.icon;
    ico.classList.toggle('spin', state === 'busy');
    btn.classList.toggle('ok', state === 'ok');
    btn.classList.toggle('bad', state === 'err');
    if (reduceMotion()) return;
    // FLIP del ancho: del tamaño anterior al nuevo, sin saltos.
    btn.style.width = 'auto';
    const to = btn.getBoundingClientRect().width;
    btn.style.width = from + 'px';
    void btn.offsetWidth;
    btn.style.transition = 'width .28s cubic-bezier(.2,.8,.2,1), transform .12s ease, box-shadow .2s ease, background-color .2s ease';
    btn.style.width = to + 'px';
    clearTimeout(btn._morphT);
    btn._morphT = setTimeout(() => { btn.style.width = ''; btn.style.transition = ''; }, 320);
    label.classList.remove('swap-in'); ico.classList.remove('swap-in');
    void label.offsetWidth;
    label.classList.add('swap-in'); ico.classList.add('swap-in');
  }

  // ---------- abrir una incidencia guardada encima de esta (Relacionadas) ----------
  function openSaved(folder) {
    const back = `Volver a ${h.number || 'la incidencia'}`;
    if (embedded) parent.postMessage({ sie: 'open-saved', folder, back }, '*');
    else location.hash = `saved=${encodeURIComponent(folder)}&back=${encodeURIComponent(back)}`;
  }
  // Aviso en las guardadas: es la versión guardada, no lo último de SmartIT.
  if (savedMode) {
    const note = $('saved-note');
    note.append(`Versión guardada${data.saved.guardada ? ' el ' + dayMonth(data.saved.guardada) : ''}`);
    if (data.sourceUrl || h.url) {
      note.append(' · ');
      const a = el('a', 'u', 'Abrir en SmartIT para ver lo último');
      a.href = data.sourceUrl || h.url; a.target = '_blank'; a.rel = 'noopener';
      note.appendChild(a);
    }
    note.hidden = false;
  }

  // ---------- incidencias que no se guardan (eliminadas de la carpeta desde el visor) ----------
  const NOSAVE_KEY = 'noSaveList';
  const exclusionReady = savedMode || noSave ? Promise.resolve(null)
    : chrome.storage.local.get(NOSAVE_KEY).then(r => (r[NOSAVE_KEY] || {})[h.number] || null).catch(() => null);
  async function forgetExclusion() {
    try {
      const r = await chrome.storage.local.get(NOSAVE_KEY);
      const list = r[NOSAVE_KEY] || {};
      if (h.number in list) { delete list[h.number]; await chrome.storage.local.set({ [NOSAVE_KEY]: list }); }
    } catch (_) {}
    $('nosave-note').hidden = true;
  }
  async function rememberExclusion() {
    try {
      const r = await chrome.storage.local.get(NOSAVE_KEY);
      const list = r[NOSAVE_KEY] || {};
      list[h.number] = { at: Date.now() };
      await chrome.storage.local.set({ [NOSAVE_KEY]: list });
    } catch (_) {}
  }

  // ---------- Relacionadas siempre al día ----------
  // Tras cada guardado, cambio de etiquetas o eliminación se deja una marca; los demás visores abiertos
  // (en cualquier pestaña) y «Ver guardadas» la ven y se actualizan. También al volver a mostrarse este
  // visor (al reabrirlo desde la caché o al volver con la flecha).
  const VID = Math.random().toString(36).slice(2);
  const announceIndex = () => chrome.storage.local.set({ indexUpdatedAt: { t: Date.now(), by: VID } }).catch(() => {});
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch.indexUpdatedAt && ch.indexUpdatedAt.newValue && ch.indexUpdatedAt.newValue.by !== VID) refreshRelated({ flash: true });
    });
  } catch (_) {}
  window.addEventListener('message', e => { if (e.source === parent && e.data && e.data.sie === 'viewer-shown') refreshRelated({ flash: true }); });

  // ---------- guardado automático ----------
  // Se guarda la incidencia completa al abrirla (export nuevo) y al pulsar el icono; los cambios de
  // etiquetas solo tocan clasificacion.md y el índice, aplicando lo añadido/quitado sobre lo que haya
  // en el archivo (así no se pisan las etiquetas que haya puesto el agente mientras tanto).
  let syncedTags = null;          // etiquetas tal como quedaron en la carpeta tras el último guardado
  let saving = null;              // guardado completo en curso (promesa)
  let tagSyncT = null;
  const setSync = (state, extra = {}) => { Object.assign(sync, { reason: '', error: '' }, extra, { state }); renderSaveStatus(); };
  async function saveAll() {
    if (saving) return saving;
    clearTimeout(tagSyncT);
    setSync('saving');
    saving = (async () => {
      try {
        const { folder, files, meta } = filesToSave();
        const r = await chrome.runtime.sendMessage({ type: 'save-files', folder, files, meta });
        if (r && r.ok) { await afterSave(r); setSync('ok'); refreshFolder(); announceIndex(); return true; }
        if (r && (r.reason === 'no-folder' || r.reason === 'permission')) { setSync('error', { reason: r.reason }); return false; }
        throw new Error((r && r.error) || 'sin respuesta');
      } catch (err) {
        console.error('[SmartIT export]', err);
        setSync('error', { reason: 'error', error: err.message || String(err) });
        return false;
      } finally { saving = null; }
    })();
    return saving;
  }
  function scheduleTagSync() {
    if (sync.state === 'off') return; // «Ahora no» o eliminada: las etiquetas se recuerdan en el navegador
    setSync('saving'); // gira desde el primer momento hasta que queda guardado (o falla)
    clearTimeout(tagSyncT);
    tagSyncT = setTimeout(syncTags, 800);
  }
  async function syncTags() {
    tagSyncT = null;
    if (saving) { await saving; }
    if (syncedTags == null) return saveAll(); // aún no estaba en la carpeta: guardado completo
    const now = tagState.tags;
    const add = now.filter(t => !syncedTags.includes(t)), remove = syncedTags.filter(t => !now.includes(t));
    if (!add.length && !remove.length) { setSync(saveState.savedAt ? 'ok' : 'idle'); return; }
    setSync('saving');
    try {
      const r = await chrome.runtime.sendMessage({ type: 'tags-update', folder: fileSafe(h.number || 'incidencia'), add, remove });
      if (r && r.ok && r.saved === false) return saveAll();
      if (r && r.ok) {
        syncedTags = (r.tags || now).slice();
        // Si el agente cambió etiquetas mientras tanto, el visor se pone al día con las del archivo.
        if (syncedTags.join('|') !== tagState.tags.join('|') && !tagSyncT) setTags(syncedTags, { silent: true });
        if ('doc' in r) saveState.doc = r.doc || null;
        sync.at = Date.now();
        setSync('ok');
        refreshRelated({ flash: true });
        announceIndex();
        return;
      }
      if (r && (r.reason === 'no-folder' || r.reason === 'permission')) { setSync('error', { reason: r.reason }); return; }
      throw new Error((r && r.error) || 'sin respuesta');
    } catch (err) {
      console.error('[SmartIT export]', err);
      setSync('error', { reason: 'error', error: err.message || String(err) });
    }
  }
  // Pulsar el icono: si falta carpeta o permiso (o se eligió «Ahora no»), se abre la ventanita para
  // elegirla; al terminar («folderReady») se guarda. Si no, se reintenta. Mientras todo va bien es solo un icono.
  let waitingFolder = false;
  $('sync').addEventListener('click', async () => {
    if (sync.state !== 'error' && sync.state !== 'off') return; // solo icono mientras todo va bien
    let st = null;
    try { st = await chrome.runtime.sendMessage({ type: 'folder-status' }); } catch (_) {}
    if (!st || st.status !== 'granted') {
      waitingFolder = true;
      try { await chrome.runtime.sendMessage({ type: 'open-options', setup: true }); } catch (_) {}
      return;
    }
    if (sync.state === 'off') { sync.state = 'idle'; await forgetExclusion(); }
    saveAll();
  });
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.folderReady || !waitingFolder) return;
      waitingFolder = false;
      if (sync.state === 'off') { sync.state = 'idle'; forgetExclusion(); }
      saveAll();
    });
  } catch (_) {}
  // Al abrir: se espera a leer las etiquetas guardadas (para no pisarlas) y se guarda la incidencia.
  // Una incidencia guardada abierta aquí no se reescribe (no hay datos nuevos de SmartIT); sus
  // etiquetas sí se pueden cambiar y se guardan como siempre.
  if (savedMode) {
    tagsReady.then(() => {
      saveState.savedAt = data.saved.guardada || '?';
      saveState.folderName = data.saved.folderName;
      saveState.folder = data.saved.folder;
      syncedTags = tagState.tags.slice();
      sync.at = toTs(data.saved.guardada) || Date.now();
      setSync('ok');
    });
  } else if (!noSave) {
    // Si la eliminaste de la carpeta, no se vuelve a guardar sola (se avisa y el icono permite guardarla).
    Promise.all([tagsReady, exclusionReady]).then(([, excluded]) => {
      if (!excluded) return saveAll();
      setSync('off', { reason: 'excluded' });
      const note = $('nosave-note');
      note.textContent = `No se guarda en tu carpeta: la eliminaste${excluded.at ? ' el ' + new Date(excluded.at).getDate() + ' ' + MON[new Date(excluded.at).getMonth()] : ''}. Pulsa el icono de guardado para volver a guardarla.`;
      note.hidden = false;
    });
  }
  renderSaveStatus();

  async function refreshFolder() {
    // Se pregunta al documento oculto: el visor incrustado en SmartIT puede no ver la misma base de datos.
    try {
      const r = await chrome.runtime.sendMessage({ type: 'folder-status' });
      $('settings-folder').textContent = !r || !r.name ? 'Sin elegir' : r.name + (r.status === 'granted' ? '' : ' (sin permiso)');
      $('opt-folder').hidden = !(r && r.name); // «Ver guardadas» solo si hay carpeta elegida
      if (r && r.name) saveState.folderName = r.name;
    } catch (_) { $('settings-folder').textContent = 'Sin elegir'; }
  }
  refreshFolder();
  $('settings-folder-btn').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'open-options' }));

  // ---------- aviso de versión nueva ----------
  chrome.runtime.sendMessage({ type: 'update-info' }).then(info => {
    if (!info || !info.available || info.dismissed) return;
    $('update-version').textContent = `Versión nueva disponible: ${info.remote}`;
    $('update-installed').textContent = `(tienes la ${info.installed})`;
    $('update-link').href = `${info.repo}#instalación`;
    $('update').hidden = false;
    $('update-close').onclick = () => {
      $('update').hidden = true;
      chrome.runtime.sendMessage({ type: 'update-dismiss', version: info.remote })
        .then(() => { if (window.top !== window) parent.postMessage({ sie: 'update-dismissed' }, '*'); });
    };
  }).catch(() => {});

  // ---------- ajustes: tema claro / oscuro / sistema ----------
  const mq = matchMedia('(prefers-color-scheme: dark)');
  let themePref = 'light';
  function applyTheme() {
    const dark = themePref === 'dark' || (themePref === 'system' && mq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelectorAll('[data-theme-pref]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.themePref === themePref)));
    try { localStorage.setItem('sie-theme', themePref); } catch (_) {}
  }
  chrome.storage.local.get('theme').then(r => { themePref = r.theme || 'light'; applyTheme(); }).catch(() => applyTheme());
  mq.addEventListener('change', () => { if (themePref === 'system') applyTheme(); });
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.theme) { themePref = changes.theme.newValue || 'light'; applyTheme(); }
    });
  } catch (_) {}
  document.querySelectorAll('[data-theme-pref]').forEach(b => b.addEventListener('click', () => {
    themePref = b.dataset.themePref;
    applyTheme();
    chrome.storage.local.set({ theme: themePref });
  }));
  // ---------- ajustes: estilo Tarjetas / Clásico ----------
  let stylePref = 'cards';
  function applyStyle() {
    if (stylePref === 'classic') document.documentElement.dataset.style = 'classic';
    else delete document.documentElement.dataset.style;
    document.querySelectorAll('[data-style-pref]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.stylePref === stylePref)));
    try { localStorage.setItem('sie-style', stylePref); } catch (_) {}
  }
  chrome.storage.local.get('style').then(r => { stylePref = r.style === 'classic' ? 'classic' : 'cards'; applyStyle(); }).catch(() => applyStyle());
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.style) { stylePref = changes.style.newValue === 'classic' ? 'classic' : 'cards'; applyStyle(); }
    });
  } catch (_) {}
  document.querySelectorAll('[data-style-pref]').forEach(b => b.addEventListener('click', () => {
    stylePref = b.dataset.stylePref;
    applyStyle();
    chrome.storage.local.set({ style: stylePref });
  }));

  // ---------- menú «Opciones»: Ayuda, Ajustes y Ver guardadas ----------
  const optsBtn = $('opts-btn'), optsMenu = $('opts-menu');
  const setOpts = open => { optsMenu.hidden = !open; optsBtn.setAttribute('aria-expanded', String(open)); };
  optsBtn.addEventListener('click', ev => { ev.stopPropagation(); setOpts(optsMenu.hidden); if (!optsMenu.hidden) $('opt-help').focus(); });
  document.addEventListener('click', ev => { if (!optsMenu.hidden && !ev.target.closest('.opts')) setOpts(false); });
  optsMenu.addEventListener('keydown', ev => {
    const items = [...optsMenu.querySelectorAll('.opt-item:not([hidden])')];
    const i = items.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });

  // Ventanas modales (Ayuda y Ajustes): misma animación de entrada y salida.
  const modals = { help: $('help'), settings: $('settings-modal'), del: $('del-modal') };
  const openModalBox = m => { setOpts(false); m.classList.remove('closing'); m.hidden = false; m.querySelector('.help-close').focus(); };
  const closeModalBox = m => {
    if (m.hidden) return;
    m.classList.add('closing');
    setTimeout(() => { m.hidden = true; m.classList.remove('closing'); optsBtn.focus(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 170);
  };
  Object.values(modals).forEach(m => {
    m.querySelectorAll('.help-close, [data-close]').forEach(b => b.addEventListener('click', () => closeModalBox(m)));
    m.addEventListener('click', ev => { if (ev.target === m) closeModalBox(m); });
  });
  $('opt-help').addEventListener('click', () => openModalBox(modals.help));
  $('opt-settings').addEventListener('click', () => openModalBox(modals.settings));
  $('opt-folder').addEventListener('click', () => { setOpts(false); chrome.runtime.sendMessage({ type: 'open-folder-view' }); });
  // «Eliminar de la carpeta»: borra la carpeta de la incidencia (y su rastro en el índice), recuerda que
  // no hay que volver a guardarla y cierra el visor.
  $('opt-delete').addEventListener('click', async () => {
    const folder = saveState.folder || fileSafe(h.number || 'incidencia');
    $('del-title').textContent = `¿Eliminar ${h.number || 'la incidencia'} de tu carpeta?`;
    const list = $('del-list');
    list.textContent = '';
    openModalBox(modals.del);
    let r = null;
    try { r = await chrome.runtime.sendMessage({ type: 'saved-files', folder }); } catch (_) {}
    if (r && r.ok) {
      r.names.forEach(n => list.appendChild(el('li', '', n)));
      if (r.adjuntos) list.appendChild(el('li', '', `adjuntos/ (${r.adjuntos} ${r.adjuntos === 1 ? 'archivo' : 'archivos'})`));
    } else list.appendChild(el('li', '', `${saveState.folderName || 'carpeta'}/${folder}/`));
  });
  $('del-ok').addEventListener('click', async () => {
    const ok = $('del-ok');
    ok.disabled = true;
    try {
      if (saving) await saving;
      const r = await chrome.runtime.sendMessage({ type: 'remove-saved', folder: saveState.folder || fileSafe(h.number || 'incidencia') });
      if (!r || !r.ok) throw new Error((r && (r.error || r.reason)) || 'sin respuesta');
      await rememberExclusion();
      chrome.storage.local.remove(tagKey).catch(() => {});
      announceIndex();
      closeModalBox(modals.del);
      // Se cierra: en SmartIT se vuelve a la ficha (sin conservar el visor); en una guardada, a lo anterior.
      if (backLabel) goBack();
      else if (embedded) parent.postMessage({ sie: 'viewer-close', discard: true }, '*');
      else {
        saveState.savedAt = ''; setSync('off', { reason: 'excluded' });
        toast('Incidencia eliminada de tu carpeta');
      }
    } catch (err) {
      toast('No se pudo eliminar: ' + (err.message || err), { error: true });
    } finally { ok.disabled = false; }
  });
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape') return;
    const open = Object.values(modals).find(m => !m.hidden);
    if (open) { ev.stopPropagation(); closeModalBox(open); }
    else if (!optsMenu.hidden) { setOpts(false); optsBtn.focus(); }
  }, true);
})();
