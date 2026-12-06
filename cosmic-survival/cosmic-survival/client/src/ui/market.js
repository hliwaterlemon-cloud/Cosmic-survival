// Market modal. Buy/sell cargo, refuel/repair, buy new ship or weapon.
export class MarketUI {
  constructor(state) {
    this.state = state;
    this.modal = document.getElementById('market-modal');
    this.marketData = null;
    this.stationName = '';
    document.getElementById('refuelBtn').addEventListener('click', () => this.state.net.send({ type: 'refuel' }));
    document.getElementById('repairBtn').addEventListener('click', () => this.state.net.send({ type: 'repair' }));
  }

  toggle() {
    if (!this.state.self?.docked) {
      this.state.chatUI.systemMessage('Must be docked to open market.');
      return;
    }
    this.modal.classList.toggle('active');
    if (this.modal.classList.contains('active')) this.refreshIfOpen();
  }
  close() { this.modal.classList.remove('active'); }
  refreshIfOpen() {
    if (!this.modal.classList.contains('active')) return;
    // Work out station market from the current station the server reports we're at.
    // We don't have its market payload until a trade occurs; show cached + ask for a sync by doing a 0-qty buy of silicate.
    this._render();
  }
  updateMarket(m) { this.marketData = m; this._render(); }

  _render() {
    const ORES = this.state.constants.ORES;
    const SHIPS = this.state.constants.SHIPS;
    const WEAPONS = this.state.constants.WEAPONS;
    const self = this.state.self;
    const tbody = document.querySelector('#market-table tbody');
    tbody.innerHTML = '';
    const market = this.marketData || this._syntheticMarket();
    document.getElementById('market-title').textContent = `STATION MARKET`;
    for (const oreKey of Object.keys(ORES)) {
      const m = market[oreKey] || { buyPrice: ORES[oreKey].basePrice, sellPrice: ORES[oreKey].basePrice, stock: 0 };
      const have = self.cargo?.[oreKey] || 0;
      const row = document.createElement('tr');
      row.innerHTML = `
        <td style="color: rgb(${(ORES[oreKey].color >> 16) & 255}, ${(ORES[oreKey].color >> 8) & 255}, ${ORES[oreKey].color & 255})">${ORES[oreKey].name}</td>
        <td>${Math.ceil(m.buyPrice * 1.15)} ¢</td>
        <td>${Math.floor(m.sellPrice)} ¢</td>
        <td>${Math.floor(m.stock)}</td>
        <td>${have}</td>
        <td>
          <button data-ore="${oreKey}" data-act="buy">BUY</button>
          <button data-ore="${oreKey}" data-act="buyAll">BUY×10</button>
          <button data-ore="${oreKey}" data-act="sell" ${have ? '' : 'disabled'}>SELL</button>
          <button data-ore="${oreKey}" data-act="sellAll" ${have ? '' : 'disabled'}>ALL</button>
        </td>
      `;
      tbody.appendChild(row);
    }
    tbody.querySelectorAll('button').forEach((b) => b.addEventListener('click', (e) => this._handleTrade(e)));

    const shipTbody = document.querySelector('#shipyard-table tbody');
    shipTbody.innerHTML = '';
    for (const shipKey of Object.keys(SHIPS)) {
      const s = SHIPS[shipKey];
      const owned = self.ship === shipKey;
      const row = document.createElement('tr');
      row.innerHTML = `
        <td>${s.name}</td>
        <td>${s.maxHull}</td>
        <td>${s.cargo}</td>
        <td>${s.maxSpeed} m/s</td>
        <td>${s.price.toLocaleString()} ¢</td>
        <td>${owned ? 'OWNED' : `<button data-ship="${shipKey}">BUY</button>`}</td>
      `;
      shipTbody.appendChild(row);
    }
    shipTbody.querySelectorAll('button').forEach((b) => b.addEventListener('click', (e) => {
      this.state.net.send({ type: 'buyShip', ship: e.target.dataset.ship });
    }));

    const wTbody = document.querySelector('#weapons-table tbody');
    wTbody.innerHTML = '';
    for (const wKey of Object.keys(WEAPONS)) {
      const w = WEAPONS[wKey];
      if (!w.price) continue;
      const owned = (self.weaponLoadout || []).includes(wKey);
      const row = document.createElement('tr');
      row.innerHTML = `
        <td>${w.name}</td>
        <td>${w.damage}</td>
        <td>${w.rate}/s</td>
        <td>${w.range} m</td>
        <td>${w.price.toLocaleString()} ¢</td>
        <td>${owned ? 'OWNED' : `<button data-weapon="${wKey}">BUY</button>`}</td>
      `;
      wTbody.appendChild(row);
    }
    wTbody.querySelectorAll('button').forEach((b) => b.addEventListener('click', (e) => {
      this.state.net.send({ type: 'buyWeapon', weapon: e.target.dataset.weapon });
    }));
  }

  _syntheticMarket() {
    const ORES = this.state.constants.ORES;
    const out = {};
    for (const k of Object.keys(ORES)) {
      out[k] = { buyPrice: ORES[k].basePrice * 0.9, sellPrice: ORES[k].basePrice * 1.1, stock: 200 };
    }
    return out;
  }

  _handleTrade(e) {
    const ore = e.target.dataset.ore;
    const act = e.target.dataset.act;
    if (!ore) return;
    if (act === 'buy')     this.state.net.send({ type: 'buy', ore, qty: 1 });
    if (act === 'buyAll')  this.state.net.send({ type: 'buy', ore, qty: 10 });
    if (act === 'sell')    this.state.net.send({ type: 'sell', ore, qty: 1 });
    if (act === 'sellAll') this.state.net.send({ type: 'sell', ore, qty: 9999 });
  }
}
