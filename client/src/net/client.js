// Minimal WebSocket wrapper.

export class NetClient {
  constructor({ onMessage, onClose }) {
    this.onMessage = onMessage;
    this.onClose = onClose;
    this.ws = null;
    this.openResolve = null;
    this.openPromise = new Promise((r) => (this.openResolve = r));
    this.queue = [];
  }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    this.ws = new WebSocket(proto + location.host);
    this.ws.onopen = () => {
      this.openResolve();
      while (this.queue.length) this.ws.send(this.queue.shift());
    };
    this.ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        this.onMessage(msg);
      } catch (err) {
        console.warn('bad message', err);
      }
    };
    this.ws.onclose = () => this.onClose?.();
    this.ws.onerror = () => {};
  }

  waitOpen() { return this.openPromise; }

  send(obj) {
    const s = JSON.stringify(obj);
    if (this.ws && this.ws.readyState === 1) this.ws.send(s);
    else this.queue.push(s);
  }
}
