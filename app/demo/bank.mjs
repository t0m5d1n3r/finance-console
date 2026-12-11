// Demo bank client: drop-in replacement for ../comdirect.mjs with synthetic data.
// Enabled with DEMO_MODE=true. No network access, no real credentials.
import { makeData, fakeCd } from './data.mjs';

export class ComdirectError extends Error {
  constructor(m, o = {}) { super(m); Object.assign(this, o); }
}

export class Comdirect {
  constructor(_creds, { onLogin = () => {} } = {}) {
    this.f = fakeCd(makeData(new Date()));
    this.onLogin = onLogin;
    this.ok = false;
    this.phase = 'idle';
  }
  get loggedIn() { return this.ok; }
  status() { return { loggedIn: this.ok, login: { phase: this.ok ? 'done' : this.phase } }; }
  startLogin() {
    // simulates the push-TAN approval after a short delay
    this.phase = 'waiting';
    setTimeout(() => { this.ok = true; this.phase = 'done'; setTimeout(() => this.onLogin(), 300); }, 1200);
  }
  submitTan() {}
  cancelLogin() { this.phase = 'idle'; }
  keepAlive() {}
  async logout() { this.ok = false; this.phase = 'idle'; }
  async call(m, p, o) {
    if (!this.ok) throw new ComdirectError('Nicht mit der Bank verbunden', { status: 401 });
    return this.f.call(m, p, o);
  }
}
