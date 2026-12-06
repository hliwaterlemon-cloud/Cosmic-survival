// Chat log + input.
export class ChatUI {
  constructor(state) {
    this.state = state;
    this.log = document.getElementById('chat-log');
    this.input = document.getElementById('chat-input');
    this.input.addEventListener('keydown', (e) => {
      if (e.code === 'Enter') {
        const text = this.input.value.trim();
        if (text) this.state.net.send({ type: 'chat', text });
        this.input.value = '';
        this.input.classList.remove('active');
        this.input.blur();
      } else if (e.code === 'Escape') {
        this.input.value = '';
        this.input.classList.remove('active');
        this.input.blur();
      }
    });
  }

  focus() {
    this.input.classList.add('active');
    this.input.focus();
  }

  push(from, text) {
    const d = document.createElement('div');
    d.innerHTML = `<span class="from">${escapeHtml(from)}:</span> ${escapeHtml(text)}`;
    this.log.prepend(d);
    while (this.log.children.length > 12) this.log.removeChild(this.log.lastChild);
  }

  systemMessage(text) {
    const d = document.createElement('div');
    d.style.color = '#f6c46a';
    d.innerHTML = `<i>— ${escapeHtml(text)}</i>`;
    this.log.prepend(d);
    while (this.log.children.length > 12) this.log.removeChild(this.log.lastChild);
  }
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
