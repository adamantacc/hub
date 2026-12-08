// Subcontractors (SUB form). Placeholder until the form moves into the hub.
import { h } from '../lib.js';

export default {
  id: 'subcontractors',
  title: 'Subcontractors',
  section: 'Forms',
  needs: 'subcontractors',
  render(el) {
    el.append(
      h('div.page-head', h('h1.page-title', 'Subcontractors')),
      h('p.placeholder', 'The New Subcontractor Form (SUB) will live here: client links and PINs, submissions, and right-to-work choices. Clients and their subcontractors keep using the existing form; this page is the staff view of it.'),
    );
  },
};
