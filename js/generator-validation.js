// Shared strict checks used at generation time. Recommendations remain warnings;
// these checks only reject malformed input or values the geometry engine would clamp.
export function strictNumber(raw) {
  const text = String(raw ?? '').trim();
  if (!/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(text)) return null;
  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

export function validateFields(definitions) {
  const errors = [];
  for (const rule of definitions) {
    const input = document.getElementById(rule.id);
    if (!input) continue;
    const raw = String(input.value ?? '').trim();
    if (!raw && rule.optional) continue;
    const value = strictNumber(raw);
    if (value == null) {
      errors.push({ id: rule.id, message: `${rule.label}: vnesite samo število${rule.unit ? ` (${rule.unit})` : ''}.` });
      continue;
    }
    if (rule.exclusiveMin && rule.min != null && value <= rule.min) errors.push({ id: rule.id, message: `${rule.label}: vrednost mora biti večja od ${rule.min}${rule.unit ? ` ${rule.unit}` : ''}.` });
    else if (rule.min != null && value < rule.min) errors.push({ id: rule.id, message: `${rule.label}: najmanjša podprta vrednost je ${rule.min}${rule.unit ? ` ${rule.unit}` : ''}.` });
    if (rule.max != null && value > rule.max) errors.push({ id: rule.id, message: `${rule.label}: največja podprta vrednost je ${rule.max}${rule.unit ? ` ${rule.unit}` : ''}.` });
  }
  return errors;
}

export function validateRows(textareaId, { fields, minFields = fields, maxFields = fields, label, validateRow } = {}) {
  const textarea = document.getElementById(textareaId);
  if (!textarea) return [];
  const rows = String(textarea.value || '').split(/\r?\n/).map(row => row.trim()).filter(Boolean);
  const errors = [];
  rows.forEach((row, index) => {
    const parts = row.split(/[,;\t]/).map(part => part.trim());
    if (parts.length < minFields || parts.length > maxFields) {
      errors.push({ id: textareaId, message: `${label} – vrstica ${index + 1}: pričakujem ${minFields === maxFields ? `${fields} polj` : `${minFields}–${maxFields} polj`}.` });
      return;
    }
    const values = parts.slice(0, fields).map(strictNumber);
    if (values.some(value => value == null)) {
      errors.push({ id: textareaId, message: `${label} – vrstica ${index + 1}: koordinate in mere morajo biti zapisana kot števila.` });
      return;
    }
    const message = validateRow?.(values, parts, rows.length);
    if (message) errors.push({ id: textareaId, message: `${label} – vrstica ${index + 1}: ${message}` });
  });
  return errors;
}

export function presentValidationErrors(containerId, errors) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  if (!errors.length) return;
  const list = document.createElement('div');
  list.className = 'warn-box red';
  list.setAttribute('role', 'alert');
  list.setAttribute('aria-live', 'assertive');
  const title = document.createElement('b');
  title.textContent = 'Generiranje ustavljeno – popravite vnos:';
  list.appendChild(title);
  const ul = document.createElement('ul');
  for (const error of errors) {
    const li = document.createElement('li');
    li.textContent = error.message;
    ul.appendChild(li);
    const input = document.getElementById(error.id);
    input?.classList.add('invalid');
    input?.setAttribute('aria-invalid', 'true');
  }
  list.appendChild(ul);
  container.appendChild(list);
  document.getElementById(errors[0].id)?.focus?.();
}

export function clearValidationMarks(root) {
  root?.querySelectorAll('[aria-invalid="true"]').forEach(input => {
    input.removeAttribute('aria-invalid');
    input.classList.remove('invalid');
  });
}
