"use strict";

// Capital and exposure always have separate denominators. Only the two stock
// views can change denominators, and filtering never renormalizes the results.
const { countries, positions, sources, indices } = portfolio;
const byId = id => document.getElementById(id);
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "EUR" });
const integer = new Intl.NumberFormat("en-US");
const eur = n => n > 0 && n < .005 ? "<€0.01" : money.format(n);
const pct = n => n > 0 && n < .00005 ? "<0.01%" : (100 * n).toFixed(2) + "%";
const factor = item => (item.exposure / item.capital).toFixed(2) + "×";
const text = s => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const normalize = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const distinct = list => [...new Set(list)];
const sum = (items, field) => items.reduce((total, item) => total + item[field], 0);
const amounts = items => ({ capital: sum(items, "capital"), exposure: sum(items, "exposure") });
const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const sourceDate = id => dates.format(new Date(sources[id][1]));
const group = (name, parts, note = "") => ({ name, parts, note, ...amounts(parts) });
const ranked = rows => rows.slice().sort((a, b) => b.exposure - a.exposure);

const companies = constituents.map(([name, ticker, isin, sector, rows]) => {
  const parts = rows.map(([source, iso, capital, exposure]) =>
    ({ source, iso, capital, exposure, name: sources[source][0], info: sourceDate(source) }));
  return { name, ticker, isin, sector, search: normalize([name, ticker, isin, sector].join(" ")), parts, ...amounts(parts) };
});
const full = amounts(positions);
const stocks = amounts(companies);
const property = positions.find(p => p.kind === "Property");
const wallet = positions.filter(p => ["Crypto", "Stablecoin", "FiatX"].includes(p.kind));
const insurance = positions.find(p => p.kind === "Unallocated insurance");
const funds = positions.filter(p => p.source);
const securities = funds.filter(p => p.kind !== "Insurance");
const leveraged = funds.filter(p => p.kind === "Leveraged product");
const fundRemainder = sum(funds, "capital") - stocks.capital;
const residual = { name: "Other net fund assets", capital: fundRemainder, exposure: fundRemainder };
const neutral = group("Crypto & wallet assets", wallet, "Crypto, USDC and FiatX stay in the totals without a country assignment.");
const unassigned = group("Unallocated", [insurance, residual], "The remaining policy balances and net assets inside funds have no assigned country.");

// Split country contributions before grouping. One issuer can have two local
// listings in different countries, but the companies view counts it only once.
const byCountry = new Map();
for (const company of companies) {
  for (const iso of distinct(company.parts.map(p => p.iso))) {
    if (!byCountry.has(iso)) byCountry.set(iso, []);
    byCountry.get(iso).push({ name: company.name, ...amounts(company.parts.filter(p => p.iso === iso)) });
  }
}
function countryRows(stocksOnly) {
  const rows = [...byCountry].map(([iso, list]) => {
    const count = integer.format(list.length) + (list.length === 1 ? " company" : " companies");
    const parts = [{ name: "Shares in " + count, ...amounts(list) }];
    const withProperty = !stocksOnly && iso === "DE";
    if (withProperty) parts.push(property);
    const item = group(countries[iso], parts, withProperty
      ? "The property contributes the equity I own to capital and the purchase price to exposure."
      : "Leading stocks by exposure include " + ranked(list).slice(0, 3).map(c => c.name).join(", ") + ".");
    item.iso = iso;
    item.info = withProperty ? "Stocks + property" : count;
    return item;
  });
  if (!stocksOnly) rows.push({ ...neutral, info: "No country" }, { ...unassigned, info: "Policies + funds" });
  return rows;
}

function positionRow(p) {
  const item = { ...p, info: p.kind + " · " + factor(p) };
  if (p.source) {
    item.note = sources[p.source][0] + " · Holdings dated " + sourceDate(p.source) + ".";
    if (p.kind === "Leveraged product") {
      item.note += " The daily target adds " + eur(p.exposure - p.capital) + " of exposure.";
      if (p.code === "XS2771642134") item.note += " Nasdaq-100 stocks approximate the futures. Product identified by name.";
    }
    if (p.kind === "Insurance") item.note += " Estimated stock allocation across four policies.";
    item.holding = funds.indexOf(p);
    if (indices.includes(p.source)) item.index = p.source;
  } else if (p === property) {
    item.note = "The " + eur(p.exposure) + " purchase price less " + eur(p.exposure - p.capital) + " of mortgage debt gives the equity in this property. Both amounts count toward Germany.";
  } else if (p === insurance) {
    item.note = unassigned.note;
  } else {
    item.note = neutral.note;
  }
  if (p.code) item.note += " · " + p.code;
  return item;
}
const stockParts = Object.keys(sources).map(id => ({
  source: id, name: sources[id][0], ...amounts(companies.flatMap(c => c.parts.filter(p => p.source === id)))
}));
// Three Nasdaq products share a normalized index. The modeled insurance
// portion is fully invested, while the actual World ETF retains its cash.
function throughHolding(part, holding) {
  const same = funds.filter(p => p.source === holding.source);
  if (same.length === 1) return part;
  const base = stockParts.find(p => p.source === holding.source).capital;
  const assigned = holding.kind === "Equity fund" ? base - sum(same.filter(p => p !== holding), "capital") : holding.capital;
  const capital = part.capital * assigned / base;
  return { ...part, name: holding.name, capital, exposure: capital * holding.exposure / holding.capital };
}
const assetClasses = [
  group("Company shares", stockParts, "The stock portion across all products, including the estimated shares in the insurance policies."),
  positionRow(property),
  group("Crypto", wallet.filter(p => p.kind === "Crypto")),
  group("Stablecoins", wallet.filter(p => p.kind === "Stablecoin")),
  group("FiatX", wallet.filter(p => p.kind === "FiatX")),
  positionRow(insurance),
  { ...residual, note: "The balance left inside funds after accounting for the shares that could be identified." }
];
const ratios = [
  group("Whole portfolio", [...funds, insurance, property, neutral], "The six products add daily exposure and the outstanding mortgage brings the property up to its purchase price."),
  group("Without property", [...funds, insurance, neutral], "All holdings except the property and its mortgage."),
  group("Securities", securities, "The twelve securities held outside the policies."),
  group("Equity products", funds, "Includes the modeled stock portion of the policies and the residual assets inside funds."),
  group("Leveraged products", leveraged, "The six products at their daily leverage targets."),
  group("Nasdaq-100 products", leveraged.filter(p => p.source === "NDX"), "The three products based on the Nasdaq-100. The 5× product tracks futures."),
  positionRow(property)
];

const state = { view: "countries", stocksOnly: false, grouped: false, drivers: false, sort: "exposure", reverse: true, page: 0 };
const pageSize = 50;
const modeKey = () => ({ countries: "stocksOnly", companies: "stocksOnly", positions: "grouped", leverage: "drivers" })[state.view];
const options = (label, values) => '<option value="">' + label + '</option>' +
  values.map(([k, v]) => '<option value="' + text(k) + '">' + text(v) + '</option>').join("");
byId("country").innerHTML = options("All countries", Object.entries(countries).sort((a,b) => a[1].localeCompare(b[1])));
byId("holding").innerHTML = options("All holdings", funds.map((p, i) => [i, "Via " + p.name]));
byId("membership").innerHTML = options("All companies", indices.map(id => [id, "In " + sources[id][0]]));
byId("dates").innerHTML = Object.keys(sources).map(id => '<dt>' + text(sources[id][0]) + '</dt><dd>' + sourceDate(id) + '</dd>').join("");

function selectedCompanies() {
  const query = normalize(byId("search").value);
  const iso = byId("country").value;
  const index = byId("membership").value;
  const holding = funds[byId("holding").value];
  const matches = p => (!iso || p.iso === iso) && (!holding || p.source === holding.source);
  return companies.filter(c => c.search.includes(query)
    && (!index || c.parts.some(p => p.source === index))
    && c.parts.some(matches)).map(c => {
      let parts = c.parts.filter(matches);
      if (holding) parts = parts.map(p => throughHolding(p, holding));
      const place = distinct(parts.map(p => p.iso)).join(" / ");
      return { ...c, parts, ...amounts(parts), info: [place, c.ticker || c.sector].join(" · "),
        note: [c.sector, c.isin].join(" · ") };
    });
}

function setup() {
  const key = modeKey();
  const labels = {
    stocksOnly: ["Whole portfolio", "Stocks only"],
    grouped: ["All positions", "Asset classes"],
    drivers: ["Portfolio ratios", "Individual drivers"]
  }[key];
  document.querySelectorAll("nav button").forEach(button => button.setAttribute("aria-pressed", button.dataset.view === state.view));
  byId("mode").setAttribute("aria-label", key === "stocksOnly" ? "Percentage base" : "Breakdown");
  byId("mode").innerHTML = labels.map((label, i) =>
    '<button aria-pressed="' + (state[key] === Boolean(i)) + '">' + label + '</button>').join("");
  byId("filters").hidden = state.view !== "companies";
  byId("hint").textContent = {
    countries: state.stocksOnly ? "Each column totals 100% of identified stocks. Open a row to see the companies." : "Germany includes my property. Wallet assets have no country. Open a row for details.",
    companies: "Choose “Via” for one holding or “In” for index members across all holdings. Open a company for details.",
    positions: state.grouped ? "Funds are split into their stocks and remaining net assets." : "Each position counts once. The multiple shows exposure per euro of capital.",
    leverage: state.drivers ? "The six daily targets and the mortgage add to exposure. Open a row to see how much." : "Each ratio covers a different part of my portfolio. The groups overlap."
  }[state.view];
  render();
}

function chartHeader(denominator, ratiosView) {
  const names = { countries: "Country", companies: "Company", positions: state.grouped ? "Asset class" : "Holding", leverage: "Group" };
  const labels = { name: names[state.view], capital: "Capital", exposure: "Exposure" };
  byId("head").innerHTML = Object.entries(labels).map(([field, label]) => {
    const arrow = state.sort === field ? (state.reverse ? " ↓" : " ↑") : "";
    const caption = field === "name" ? (ratiosView ? "Leverage" : "Share of total") : eur(denominator[field]);
    return '<button class="' + field + '" data-sort="' + field + '" aria-label="Sort by ' + label +
      (arrow ? (state.reverse ? ', descending' : ', ascending') : '') + '"><span>' + label + arrow +
      '</span><strong>' + caption + '</strong></button>';
  }).join("");
}

function detail(item, leverageView) {
  let html = "";
  if (item.parts) {
    html += '<div class="grid legend"><span>Breakdown</span><span>Capital</span><span>Exposure</span></div>';
    for (const p of ranked(item.parts)) {
      html += '<div class="grid"><span>' + text(p.name) + (p.info ? '<small>' + text(p.info) + '</small>' : '') +
        '</span><span>' + text(eur(p.capital)) + '</span><span>' + text(eur(p.exposure)) + '</span></div>';
    }
  }
  if (leverageView) html += '<p><b>Additional exposure ' + eur(item.exposure - item.capital) + '</b></p>';
  if (item.note) html += '<p>' + text(item.note) + '</p>';
  if (item.holding !== undefined) {
    html += '<button data-holding="' + item.holding + '">Stocks via this holding →</button>';
  }
  if (item.iso || item.index) {
    html += '<button data-country="' + (item.iso || "") + '" data-index="' + (item.index || "") + '">Explore companies in ' +
      text(item.iso ? countries[item.iso] : sources[item.index][0]) + ' →</button>';
  }
  return '<div class="detail">' + html + '</div>';
}

function metric(item, field, denominator, scale) {
  const share = item[field] / denominator[field];
  const label = pct(share);
  return '<span class="metric ' + field + '"><span class="amount"><span>' + text(eur(item[field])) +
    '</span><b>' + text(label) + '</b></span><span class="track" aria-hidden="true"><i style="width:' +
    (100 * share / scale) + '%"></i></span></span>';
}

function render() {
  const view = state.view;
  const denominator = modeKey() === "stocksOnly" && state.stocksOnly ? stocks : full;
  const leverageView = view === "leverage";
  let list;
  switch (view) {
    case "countries": list = countryRows(state.stocksOnly); break;
    case "companies": list = selectedCompanies(); break;
    case "positions": list = state.grouped ? assetClasses.slice() : positions.map(positionRow); break;
    case "leverage":
      list = state.drivers ? [...leveraged, property].map(positionRow) : ratios.slice();
      break;
  }
  list.sort((a, b) => (state.reverse ? -1 : 1) * (state.sort === "name"
    ? a.name.localeCompare(b.name) : a[state.sort] - b[state.sort]));
  const selection = byId("selection");
  selection.hidden = view !== "companies";
  if (!selection.hidden) {
    const total = amounts(list);
    selection.innerHTML = integer.format(list.length) + ' matched · Capital <b>' + text(eur(total.capital)) +
      '</b> · Exposure <b>' + text(eur(total.exposure)) + ' (' + text(pct(total.exposure / denominator.exposure)) + ')</b>';
    const index = byId("membership").value;
    if (index && !byId("holding").value && list.length) {
      const via = sum(list.flatMap(item => item.parts.filter(p => p.source === index)), "exposure");
      selection.innerHTML += '<br>Via ' + text(sources[index][0]) + ' <b>' + text(eur(via)) +
        '</b> · Other sources <b>' + text(eur(total.exposure - via)) + '</b>';
    }
  }
  chartHeader(denominator, leverageView);
  const max = Math.max(0, ...list.map(r => Math.max(r.capital / denominator.capital, r.exposure / denominator.exposure)));
  const scale = [.01, .025, .05, .1, .2, .25, .5, .75, 1].find(v => v >= max - 1e-10) || 1;
  const start = state.page * pageSize;
  const end = Math.min(start + pageSize, list.length);
  const rows = byId("rows");
  rows.innerHTML = list.slice(start, end).map(item => {
    const info = leverageView ? factor(item) + " leverage" : item.info;
    return '<details><summary class="grid"><span class="identity"><span><b>' + text(item.name) + '</b>' +
      (info ? '<small>' + text(info) + '</small>' : '') + '</span></span>' +
      metric(item, "capital", denominator, scale) + metric(item, "exposure", denominator, scale) +
      '</summary>' + detail(item, leverageView) + '</details>';
  }).join("") || '<p class="empty">No companies match. Try a different name or reset the filters.</p>';
  rows.scrollTop = 0;
  byId("key").textContent = list.length ? "Bar scale 0–" + (scale * 100) + "% · " +
    (denominator === stocks ? "Stocks only" : "Whole portfolio") : "";
  byId("count").textContent = list.length ? (start + 1) + "–" + end + " of " + integer.format(list.length) : "No results";
  byId("prev").disabled = start === 0;
  byId("next").disabled = end === list.length;
  byId("prev").hidden = byId("next").hidden = list.length <= pageSize;
}

function resetFilters() {
  for (const id of ["search", "country", "membership", "holding"]) byId(id).value = "";
}
function changeView(view) {
  Object.assign(state, { view, page: 0, sort: "exposure", reverse: true });
  setup();
}
document.querySelector("nav").addEventListener("click", event => {
  if (event.target.dataset.view) changeView(event.target.dataset.view);
});
byId("mode").addEventListener("click", event => {
  if (event.target.tagName !== "BUTTON") return;
  const value = event.target === byId("mode").lastElementChild;
  state[modeKey()] = value;
  state.page = 0;
  setup();
  byId("mode").children[Number(value)].focus({ preventScroll: true });
});
byId("head").addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  const field = button.dataset.sort;
  state.reverse = state.sort === field ? !state.reverse : field !== "name";
  state.sort = field;
  state.page = 0;
  render();
  byId("head").querySelector("." + field).focus({ preventScroll: true });
});
byId("filters").addEventListener("input", () => { state.page = 0; render(); });
byId("reset").onclick = () => { resetFilters(); state.page = 0; render(); };
byId("rows").addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  resetFilters();
  byId("country").value = button.dataset.country || "";
  byId("membership").value = button.dataset.index || "";
  byId("holding").value = button.dataset.holding || "";
  changeView("companies");
  document.querySelector('[data-view="companies"]').focus({ preventScroll: true });
});
byId("rows").addEventListener("toggle", event => {
  const item = event.target;
  if (!item.open) return;
  const box = byId("rows").getBoundingClientRect();
  const bounds = item.getBoundingClientRect();
  if (bounds.bottom > box.bottom) byId("rows").scrollTop += Math.min(bounds.top - box.top, bounds.bottom - box.bottom);
}, true);
byId("prev").onclick = () => { state.page--; render(); };
byId("next").onclick = () => { state.page++; render(); };
const dialog = document.querySelector("dialog");
byId("about").onclick = () => dialog.showModal();
byId("close").onclick = () => dialog.close();
setup();
