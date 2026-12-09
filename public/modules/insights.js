// Business › Overview: the picture across the whole firm. To be designed.
import { h } from '../lib.js';

export default {
  id: 'business',
  title: 'Overview',
  section: 'Business',
  needs: 'monitoring',
  render(el) {
    el.append(
      h('div.page-head', h('h1.page-title', 'Business overview')),
      h('p.placeholder', 'Coming next: the whole firm at a glance — income, clients, growth, and which clients pay less than the work.'),
    );
  },
};
