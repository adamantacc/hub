// Pricing › Insights: the picture across all clients. To be designed.
import { h } from '../lib.js';

export default {
  id: 'insights',
  title: 'Insights',
  section: 'Pricing',
  needs: 'monitoring',
  render(el) {
    el.append(
      h('div.page-head', h('h1.page-title', 'Insights')),
      h('p.placeholder', 'Coming next: time spent against transactions for every client, which package each client fits, and trends across the year.'),
    );
  },
};
