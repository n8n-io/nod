window.boxes = (
  parent,
  { count = 6, from = 0, label = 'Digit', maxLength = 1, ...properties } = {},
) =>
  Array.from({ length: count }, (_, index) => {
    const box = Object.assign(document.createElement('input'), {
      className: 'box',
      inputMode: 'numeric',
      ...properties,
    });
    if (maxLength) box.maxLength = maxLength;
    box.setAttribute('aria-label', `${label} ${from + index + 1}`);
    parent.append(box);
    return box;
  });

window.finish = (code) => {
  location.href = new URL(`../../done/?code=${encodeURIComponent(code)}`, location.href);
};

window.submits = (read, valid = /^\d{6}$/) => {
  document.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const code = read();
    if (valid.test(code)) window.finish(code);
    else document.getElementById('message').textContent = 'Enter the whole code.';
  });
};
