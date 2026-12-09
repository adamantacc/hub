// Module registry (server side). To add a module: create src/modules/<name>.js
// exporting register(router), list it here, and add its page in public/modules/index.js.
import * as clients from './clients.js';
import * as imports from './imports.js';
import * as people from './people.js';
import * as prices from './prices.js';
import * as team from './team.js';

export const modules = [clients, imports, people, prices, team];
