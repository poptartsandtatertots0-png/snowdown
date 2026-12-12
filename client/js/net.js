// WebSocket connection with automatic reconnection + clock sync.
export class Net {
  constructor() {
    this.handlers = {};
    this.ws = null;
    this.open = false;
    this.token = sessionStorage.getItem('sd_token') || null;
    this.hello = null;
    this.retry = 0;
    this.rtt = 80;
    this.offset = null; // serverTime - performance.now()/1000
    this.wantRoom = false;
    this._pingTimer = null;
  }
  on(t, fn) { (this.handlers[t] ||= []).push(fn); }
  emit(t, m) { (this.handlers[t] || []).forEach((f) => f(m)); }

  url() {
    const q = new URLSearchParams(location.search).get('server');
    if (q) return q;
    return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  }

  connect(hello) {
    if (hello) this.hello = hello;
    if (this.ws && this.ws.readyState <= 1) return;
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => {
      this.open = true;
      this.retry = 0;
      this.send({ t: 'hello', ...this.hello, token: this.wantRoom ? this.token : null });
      this.emit('open');
      clearInterval(this._pingTimer);
      this._pingTimer = setInterval(() => this.ping(), 2000);
      this.ping();
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pong') {
        const nowS = performance.now() / 1000;
        const rtt = nowS - m.c;
        this.rtt = this.rtt * 0.7 + rtt * 1000 * 0.3;
        const off = m.s + rtt / 2 - nowS;
        this.offset = this.offset == null ? off : this.offset * 0.85 + off * 0.15;
        return;
      }
      if (m.t === 'joined') {
        this.token = m.token;
        sessionStorage.setItem('sd_token', m.token);
        this.wantRoom = true;
        if (this.offset == null) this.offset = m.st - performance.now() / 1000;
      }
      this.emit(m.t, m);
    };
    ws.onclose = () => {
      const was = this.open;
      this.open = false;
      clearInterval(this._pingTimer);
      if (was) this.emit('lost');
      const delay = Math.min(5000, 400 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => {};
  }

  ping() { this.send({ t: 'ping', c: performance.now() / 1000, rtt: Math.round(this.rtt) }); }
  serverNow() { return performance.now() / 1000 + (this.offset || 0); }
  send(m) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  leave() {
    this.wantRoom = false;
    this.token = null;
    sessionStorage.removeItem('sd_token');
    this.send({ t: 'leave' });
  }
}
