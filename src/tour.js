// Guía paso a paso: resalta un elemento de la pantalla y muestra un cartel explicando qué hace.
// steps: [{ target: selector, title, text, before?: () => void }]

export function startTour(steps, onEnd) {
  const root = document.createElement('div');
  root.className = 'tour';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  const hole = document.createElement('div');
  hole.className = 'tour-hole';
  const bubble = document.createElement('div');
  bubble.className = 'tour-bubble';
  root.append(hole, bubble);
  document.body.append(root);

  let i = 0;
  let current = null;

  const end = () => {
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    root.remove();
    onEnd?.();
  };

  function place() {
    if (!current) return;
    const r = current.getBoundingClientRect();
    const pad = 6;
    Object.assign(hole.style, {
      top: `${r.top - pad}px`,
      left: `${r.left - pad}px`,
      width: `${r.width + pad * 2}px`,
      height: `${r.height + pad * 2}px`,
    });
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const bw = Math.min(420, vw - 24);
    bubble.style.width = `${bw}px`;
    bubble.style.left = `${Math.max(12, Math.min(vw - bw - 12, r.left + r.width / 2 - bw / 2))}px`;
    const bh = bubble.offsetHeight;
    const below = r.bottom + pad + 12;
    bubble.style.top = below + bh < vh - 8 ? `${below}px` : `${Math.max(8, r.top - pad - 12 - bh)}px`;
  }

  function show() {
    const step = steps[i];
    step.before?.();
    const el = document.querySelector(step.target);
    if (!el || !el.getClientRects().length) {
      next();
      return;
    }
    current = el;
    bubble.replaceChildren();
    const h = document.createElement('h3');
    h.textContent = step.title;
    const p = document.createElement('p');
    p.textContent = step.text;
    const foot = document.createElement('div');
    foot.className = 'tour-foot';
    const count = document.createElement('span');
    count.className = 'tour-step';
    count.textContent = `${i + 1} de ${steps.length}`;
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.textContent = 'Saltar';
    skip.addEventListener('click', end);
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'primary';
    go.textContent = i === steps.length - 1 ? 'Terminar' : 'Siguiente';
    go.addEventListener('click', next);
    foot.append(count, ...(i < steps.length - 1 ? [skip] : []), go);
    bubble.append(h, p, foot);
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    place();
    go.focus();
  }

  function next() {
    i += 1;
    if (i >= steps.length) end();
    else show();
  }

  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, true);
  show();
}
