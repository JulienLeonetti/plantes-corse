export const el = id => document.getElementById(id);

export function createIcon(name) {
  const icon = document.createElement('i');
  icon.dataset.lucide = name;
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}
export function renderIcons(root = document) {
  if (window.lucide) window.lucide.createIcons({ root, attrs: { 'aria-hidden': 'true', focusable: 'false', 'stroke-width': 1.8 } });
}
export function setButtonContent(button, text, iconName) {
  const label = document.createElement('span'); label.textContent = text;
  button.replaceChildren(createIcon(iconName), label);
  renderIcons(button);
}
