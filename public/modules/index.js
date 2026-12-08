// Pages. Each: { id, title, section, needs (section key), hidden, parent, render(container, query) }.
// Pages with the same `section` are grouped under that heading in the menu.
import clients from './clients.js';
import client from './client.js';
import overview from './overview.js';
import monitor from './monitor.js';
import insights from './insights.js';
import prices from './pricelist.js';
import subcontractors from './subcontractors.js';
import settings from './settings.js';

export const pages = [clients, client, overview, monitor, insights, prices, subcontractors, settings];
