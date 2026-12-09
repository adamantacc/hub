// Pages. Each: { id, title, section, needs (section key), hidden, parent, render(container, query) }.
// Pages with the same `section` are grouped under that heading in the menu; section '' sits at the top with no heading.
import clients from './clients.js';
import client from './client.js';
import monitor from './monitor.js';
import business from './insights.js';
import team from './team.js';
import prices from './pricelist.js';
import subcontractors from './subcontractors.js';
import settings from './settings.js';

export const pages = [clients, client, monitor, business, team, prices, subcontractors, settings];
