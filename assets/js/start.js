/**
 * The page's entry: load the language, then the tracker. The tracker is imported only
 * after that because its modules look their texts up while they load.
 */

import { initI18n } from "./i18n.js";

initI18n().then(() => import("./main.js"));
