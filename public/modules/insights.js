// Business › Overview: the picture across the whole firm. To be designed together before anything goes here.
import { h } from '../lib.js';

export default {
  id: 'business',
  title: 'Overview',
  section: 'Business',
  needs: 'monitoring',
  render(el) {
    el.append(
      h('div.page-head', h('h1.page-title', 'Business overview')),
      h('p.placeholder', 'Coming next.'),
    );
  },
};
