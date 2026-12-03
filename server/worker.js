// Serveur de « Courses & recettes » : un Worker Cloudflare + une base D1.
//  - /api/recipes : catalogue public de recettes (lecture libre, écriture avec le code personnel de l'appli)
//  - /api/sync    : copie des données d'une personne, seulement si elle a activé « Connecter un assistant »
//  - /mcp/<code>  : serveur MCP (Claude, ChatGPT…) qui lit cette copie et dépose des propositions pour l'appli
// Tout le reste (l'appli elle-même) est servi comme fichiers statiques.
import "./shim.js";
import "../data.js";
import "../recettes.js";

const DATA = globalThis.DATA;
const AL = DATA.aliments;
const UNITS = ["g", "pc", "cc", "cs"], UNIT_G = { cc: 3, cs: 15 };
const TYPES = ["proteine", "legumineuse", "legumes", "feculent", "dessert"];
const LOCS = ["frigo", "congel", "placard", "epices"];
const RAYS = ["Viande et poisson", "Fruits et légumes", "Crèmerie et frais", "Épicerie", "Surgelés", "Épices", "Divers"];
const MEALS = ["petitdej", "dejeuner", "collation", "diner"];

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization,content-type,accept,mcp-session-id,mcp-protocol-version",
  "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
  "access-control-max-age": "86400"
};
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", ...CORS, ...h } });
const fail = (status, error) => json({ error }, status);
const uidOk = u => /^[a-z0-9]{20,40}$/.test(u || "");
const str = (x, n) => String(x ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, n);
const rid = p => p + Date.now().toString(36) + [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(36)).join("").slice(0, 5);
async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}
const bearer = req => (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
async function readBody(req, max) {
  const t = await req.text();
  if (t.length > max) throw new Error("trop volumineux");
  return JSON.parse(t);
}

// ---------- Recettes : nettoyage et calculs ----------
function cleanAlim(a) {
  const n = str(a && a.n, 60); if (!n) throw new Error("aliment sans nom");
  const num = (x, max) => Math.min(max, Math.max(0, +x || 0));
  const np = str(a.np, 60), pc = num(a.pc, 5000);
  return { n, ...(np ? { np } : {}), k: num(a.k, 900), p: num(a.p, 100), ...(pc ? { pc } : {}),
    loc: LOCS.includes(a.loc) ? a.loc : "placard", e: str(a.e, 8) || "🍽️", ray: RAYS.includes(a.ray) ? a.ray : "Divers" };
}
// Valeurs d'une portion, calculées depuis les ingrédients (mêmes règles que l'appli)
function nutrition(r, extra = {}) {
  let k = 0, p = 0;
  for (const g of r.ingredients) if (Array.isArray(g)) {
    const a = AL[g[2]] || extra[g[2]] || {}, w = g[1] === "g" ? g[0] : g[1] === "pc" ? g[0] * (a.pc || 0) : g[0] * UNIT_G[g[1]];
    k += w * (a.k || 0) / 100; p += w * (a.p || 0) / 100;
  }
  const n = r.n || 1;
  return { kcal: Math.round(k / n / 10) * 10, prot: Math.round(p / n) };
}
// Une recette reçue de l'extérieur : on ne garde que les champs connus, bornés. known = aliments personnels déjà connus.
function cleanRecipe(r, known = {}) {
  if (!r || typeof r !== "object") throw new Error("recette invalide");
  const nom = str(r.nom, 120); if (!nom) throw new Error("il manque le nom de la recette");
  const n = Math.min(50, Math.max(1, Math.round(+r.n || 1)));
  const ingredients = (Array.isArray(r.ingredients) ? r.ingredients : []).slice(0, 60).map(g => {
    if (typeof g === "string") return str(g, 200) || null;
    if (Array.isArray(g) && +g[0] > 0 && UNITS.includes(g[1]) && typeof g[2] === "string") return [Math.round(+g[0] * 100) / 100, g[1], str(g[2], 40)];
    return null;
  }).filter(Boolean);
  const etapes = (Array.isArray(r.etapes) ? r.etapes : []).slice(0, 40).map(e => {
    if (typeof e === "string") return str(e, 1500) || null;
    const t = e && str(e.t, 1500); if (!t) return null;
    return +e.min > 0 ? { t, min: Math.min(600, Math.round(+e.min)) } : t;
  }).filter(Boolean);
  if (!ingredients.length || !etapes.length) throw new Error("il faut au moins un ingrédient et une étape");
  const alim = {};
  for (const g of ingredients) if (Array.isArray(g) && !AL[g[2]]) {
    const a = (r.alim || {})[g[2]] || known[g[2]];
    if (!a) throw new Error(`aliment inconnu : ${g[2]}`);
    alim[g[2]] = cleanAlim(a);
  }
  const types = [...new Set((Array.isArray(r.types) ? r.types : []).filter(t => TYPES.includes(t)))];
  const out = { nom, emoji: str(r.emoji, 8) || "🍽️", n, portions: `${n} portion${n > 1 ? "s" : ""}`, temps: str(r.temps, 40) || "—",
    ...(types.length ? { types } : {}), ingredients, etapes, ...(Object.keys(alim).length ? { alim } : {}) };
  if (/^https:\/\/[^\s"<>]{4,300}$/.test(r.lien || "")) out.lien = r.lien;
  Object.assign(out, nutrition(out, alim));
  out.macros = `${out.kcal} kcal · ${out.prot} g prot. / portion`;
  return out;
}
const baseRecipes = (() => {
  let cache;
  return () => cache ||= Object.fromEntries(Object.entries(DATA.recettes).map(([id, r]) => [id, r.kcal == null ? { ...r, ...nutrition(r) } : r]));
})();
async function publicRecipes(env) {
  const { results } = await env.DB.prepare("SELECT id, data FROM recipes WHERE hidden = 0 ORDER BY created DESC LIMIT 2000").all();
  return Object.fromEntries(results.map(x => [x.id, JSON.parse(x.data)]));
}
// Publie (ou met à jour) une recette dans le catalogue public. Renvoie une erreur lisible si c'est refusé.
async function publish(env, uh, ip, id, recipe) {
  if (!/^[a-z0-9_]{3,40}$/.test(id) || DATA.recettes[id]) throw new Error("identifiant de recette invalide");
  const now = Date.now(), old = await env.DB.prepare("SELECT author FROM recipes WHERE id = ?").bind(id).first();
  if (old && old.author !== uh) throw new Error("cette recette appartient à quelqu'un d'autre");
  if (!old) {
    const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM recipes WHERE (author = ? OR ip = ?) AND created > ?").bind(uh, ip, now - 864e5).first();
    if (c.n >= 20) throw new Error("trop de recettes publiées aujourd'hui, réessaie demain");
  }
  await env.DB.prepare(`INSERT INTO recipes (id, author, ip, nom, data, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
    ON CONFLICT(id) DO UPDATE SET nom = ?4, data = ?5, updated = ?6`).bind(id, uh, ip, recipe.nom, JSON.stringify(recipe), now).run();
}

// ---------- API de l'appli ----------
async function api(req, env, path) {
  const m = req.method, uid = bearer(req), ip = await sha("ip:" + (req.headers.get("cf-connecting-ip") || ""));
  if (path === "/api/recipes" && m === "GET") return json({ recipes: await publicRecipes(env) }, 200, { "cache-control": "public, max-age=30" });

  if (path === "/api/recipes" && m === "POST") {
    if (!uidOk(uid)) return fail(401, "code personnel manquant");
    const b = await readBody(req, 40000);
    try { const r = cleanRecipe(b.recipe); await publish(env, await sha(uid), ip, str(b.id, 40), r); return json({ ok: true, id: b.id, recipe: r }); }
    catch (e) { return fail(400, e.message); }
  }
  const del = path.match(/^\/api\/recipes\/([a-z0-9_]{3,40})$/);
  if (del && m === "DELETE") {
    const admin = env.ADMIN && uid === env.ADMIN;
    if (!admin && !uidOk(uid)) return fail(401, "code personnel manquant");
    const q = admin ? env.DB.prepare("DELETE FROM recipes WHERE id = ?").bind(del[1])
      : env.DB.prepare("DELETE FROM recipes WHERE id = ? AND author = ?").bind(del[1], await sha(uid));
    const r = await q.run();
    return r.meta.changes ? json({ ok: true }) : fail(404, "recette introuvable ou pas la tienne");
  }

  // Lecture légère de ce que l'assistant a déposé (au retour dans l'appli, ou bouton 🔄) : rien n'est écrit,
  // l'accusé de réception part avec la synchro suivante (PUT /api/sync)
  if (path === "/api/inbox" && m === "GET") {
    if (!uidOk(uid)) return fail(401, "code personnel manquant");
    const { results } = await env.DB.prepare("SELECT id, kind, data FROM inbox WHERE uh = ? ORDER BY id LIMIT 50").bind(await sha(uid)).all();
    return json({ inbox: results.map(x => ({ id: x.id, kind: x.kind, data: JSON.parse(x.data) })) }, 200, { "cache-control": "no-store" });
  }

  // Photos des tickets de caisse, pour que l'assistant les lise (seulement avec « Connecter un assistant ») : une ligne par photo
  const rc = path.match(/^\/api\/receipts\/([a-z0-9]{2,20})(?:\/(\d{1,2}))?$/);
  if (rc) {
    if (!uidOk(uid)) return fail(401, "code personnel manquant");
    const uh = await sha(uid);
    if (m === "DELETE" && !rc[2]) { await env.DB.prepare("DELETE FROM receipts WHERE uh = ? AND id = ?").bind(uh, rc[1]).run(); return json({ ok: true }); }
    if (m === "PUT" && rc[2]) {
      const b = await readBody(req, 3_000_000), photo = String(b.photo || "");
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)) return fail(400, "photo invalide");
      const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM receipts WHERE uh = ? AND id != ?").bind(uh, rc[1]).first();
      if (c.n >= 40) return fail(400, "trop de photos de tickets en attente : fais lire ou supprime les anciens");
      await env.DB.prepare(`INSERT INTO receipts (uh, id, n, at, photo, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
        ON CONFLICT(uh, id, n) DO UPDATE SET at = ?4, photo = ?5, created = ?6`).bind(uh, rc[1], +rc[2], str(b.at, 40), photo, Date.now()).run();
      return json({ ok: true });
    }
  }

  if (path === "/api/sync") {
    if (!uidOk(uid)) return fail(401, "code personnel manquant");
    const uh = await sha(uid);
    if (m === "GET") { // restauration sur un autre appareil
      const u = await env.DB.prepare("SELECT backup, updated FROM users WHERE uh = ?").bind(uh).first();
      return u ? json({ backup: JSON.parse(u.backup || "null"), updated: u.updated }) : fail(404, "aucune donnée pour ce code");
    }
    if (m === "DELETE") {
      await env.DB.batch([env.DB.prepare("DELETE FROM users WHERE uh = ?").bind(uh), env.DB.prepare("DELETE FROM inbox WHERE uh = ?").bind(uh),
        env.DB.prepare("DELETE FROM receipts WHERE uh = ?").bind(uh)]);
      return json({ ok: true });
    }
    if (m === "PUT") {
      const b = await readBody(req, 1_500_000), ack = (Array.isArray(b.ack) ? b.ack : []).map(Number).filter(Number.isInteger).slice(0, 100);
      const st = [env.DB.prepare(`INSERT INTO users (uh, view, backup, updated) VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT(uh) DO UPDATE SET view = ?2, backup = ?3, updated = ?4`).bind(uh, JSON.stringify(b.view || {}), JSON.stringify(b.backup || null), Date.now())];
      if (ack.length) st.push(env.DB.prepare(`DELETE FROM inbox WHERE uh = ? AND id IN (${ack.map(() => "?").join(",")})`).bind(uh, ...ack));
      await env.DB.batch(st);
      const { results } = await env.DB.prepare("SELECT id, kind, data FROM inbox WHERE uh = ? ORDER BY id LIMIT 50").bind(uh).all();
      return json({ ok: true, inbox: results.map(x => ({ id: x.id, kind: x.kind, data: JSON.parse(x.data) })) });
    }
  }
  return fail(404, "inconnu");
}

// ---------- MCP ----------
const INSTRUCTIONS = `Tu es relié à l'appli « Courses & recettes » d'une personne : liste de courses, recettes avec mode cuisine, placard, journal des calories et protéines.
Tu lis une copie de ses données, envoyée par son appli (get_profile indique de quand elle date). Ce que tu écris (recette, semaine, objectifs, aliment mangé, produit retiré du placard) arrive dans son appli à sa prochaine ouverture ; la semaine envoyée avec propose_week y est lancée tout de suite, sans validation, et la liste de courses suit.
Pour préparer une semaine : get_profile (objectifs, goûts, notes), get_pantry (ce qu'il y a déjà, à utiliser d'abord), search_recipes, puis propose_week. S'il manque une recette, crée-la avec create_recipe (après list_foods pour utiliser les aliments connus : c'est ce qui permet le calcul des calories et la liste de courses).
Pour une idée de repas avec ce qu'il y a : get_pantry (placard, articles ajoutés à la main à la liste, recettes déjà faisables) ; si rien ne va, crée une recette.
Ajouter un plat à la semaine en cours sans la relancer : add_to_week.
Il manque un ingrédient au magasin : replace_ingredient (une variante de la recette prend sa place dans la semaine, la liste se met à jour), ou remove_from_list pour juste le retirer de la liste. Un article hors recette (dentifrice, jambon…) : add_to_list.
Une photo du frigo, du placard ou des courses : reconnais les produits puis add_to_pantry (avec la clé list_foods quand c'est un aliment connu).
Ticket de caisse : read_receipt pour voir la photo, puis save_receipt avec chaque ligne (les prix servent au coût des recettes, les articles vont au placard).
Ce que la personne mange : log_food le note au journal et le retire aussi du placard (donne food quand c'est un aliment connu, grams ou pieces pour la quantité mangée, finished: true si le paquet ou la boîte est fini, from_pantry: false si ça ne vient pas de chez elle : restaurant, chez quelqu'un). Un produit fini, jeté ou périmé sans repas à noter : remove_from_pantry.
Placards perso (bureau, cave, 2e frigo…) : manage_place les crée, les renomme, les vide ou les supprime ; add_to_pantry (storage) les remplit ; move_in_pantry y déplace des produits (2 bananes de la maison au bureau) ; log_food et remove_from_pantry avec place retirent de là. Ce qui est dans un placard « pas à la maison » ne compte ni pour la liste de courses ni pour les recettes faisables.
Un repas équilibré = une source de protéines + des légumes ; le féculent est facultatif. Les gens cuisinent souvent en grosses fournées : mieux vaut 3 ou 4 plats en plusieurs portions que 14 plats différents, sauf demande contraire. Parle français.`;

const P = (type, description, extra = {}) => ({ type, description, ...extra });
const NEW_FOOD = { type: "object", required: ["name", "kcal_100g", "prot_100g"], properties: {
        name: P("string", "Nom au singulier"), plural: P("string", "Pluriel"), kcal_100g: P("number", ""), prot_100g: P("number", ""), piece_g: P("number", "Poids moyen d'une pièce, si ça se compte en pièces"),
        storage: P("string", "Où ça se range", { enum: LOCS }), aisle: P("string", "Rayon", { enum: RAYS }), emoji: P("string", "") } };
const TOOLS = [
  { name: "get_profile", description: "Objectifs quotidiens (kcal, protéines), nombre de repas à couvrir par semaine, recettes favorites, notes et commentaires laissés sur les plats cuisinés, date de la dernière synchronisation.", inputSchema: { type: "object", properties: {} } },
  { name: "get_journal", description: "Ce que la personne a mangé : total kcal et protéines par jour, avec le détail des repas.", inputSchema: { type: "object", properties: { days: P("integer", "Nombre de jours en arrière (défaut 7, max 60)") } } },
  { name: "get_pantry", description: "Contenu du placard, du frigo, du congélateur et des placards perso (avec les dates limites), portions de plats déjà cuisinés mises de côté, articles ajoutés à la main à la liste de courses (envies du moment, ex. feta) et recettes déjà faisables avec tout ça (ce qu'on a, ce qui manque).", inputSchema: { type: "object", properties: {} } },
  { name: "get_week", description: "La semaine en cours : plats prévus et portions, plats déjà cuisinés et part mangée, liste de courses restante.", inputSchema: { type: "object", properties: {} } },
  { name: "search_recipes", description: "Cherche dans les recettes disponibles : recettes de base de l'appli, recettes partagées par la communauté et recettes personnelles. Renvoie un résumé (id, nom, étiquettes, portions, temps, kcal et protéines par portion, note personnelle).",
    inputSchema: { type: "object", properties: { query: P("string", "Mots à chercher dans le nom ou les ingrédients"), type: P("string", "Étiquette", { enum: TYPES }), max_kcal: P("number", "kcal max par portion"), min_prot: P("number", "Protéines min par portion (g)"), limit: P("integer", "Défaut 40") } } },
  { name: "get_recipe", description: "Une recette complète : ingrédients, étapes, valeurs par portion.", inputSchema: { type: "object", properties: { id: P("string", "Identifiant de la recette") }, required: ["id"] } },
  { name: "list_foods", description: "Les aliments connus de l'appli (clé, nom, kcal et protéines pour 100 g, poids d'une pièce). À consulter avant create_recipe.", inputSchema: { type: "object", properties: { query: P("string", "Filtre sur le nom") } } },
  { name: "create_recipe", description: "Ajoute une recette aux recettes de la personne (visible dans son appli à la prochaine ouverture). Les kcal et protéines sont calculés depuis les ingrédients. Renvoie l'id, utilisable aussitôt dans propose_week.",
    inputSchema: { type: "object", required: ["name", "servings", "ingredients", "steps"], properties: {
      name: P("string", "Nom de la recette"), emoji: P("string", "Un emoji"), servings: P("integer", "Nombre de portions"), time: P("string", "Durée, ex. « 30 min »"),
      types: P("array", "Ce qu'apporte le plat", { items: { type: "string", enum: TYPES } }),
      ingredients: P("array", "Ingrédients", { items: { type: "object", required: ["food"], properties: {
        food: P("string", "Clé ou nom d'un aliment connu (list_foods), nom d'un aliment de new_foods, ou texte libre si qty est absent (ex. « sel, poivre »)"),
        qty: P("number", "Quantité"), unit: P("string", "g, pc (pièce), cc (c. à café), cs (c. à soupe)", { enum: UNITS }) } } }),
      steps: P("array", "Étapes, dans l'ordre", { items: { type: "object", required: ["text"], properties: { text: P("string", "Ce qu'il faut faire, avec les signes de cuisson à surveiller"), timer_min: P("number", "Minuteur en minutes, si utile") } } }),
      new_foods: P("array", "Aliments absents de list_foods", { items: NEW_FOOD }),
      share: P("boolean", "true pour la publier aussi dans le catalogue public (seulement si la personne le demande)") } } },
  { name: "propose_week", description: "Lance le programme de la semaine : des recettes et un nombre de portions pour chacune. Il est appliqué dans l'appli à sa prochaine ouverture, sans validation : il remplace la semaine en cours et la liste de courses est recalculée, moins ce que la personne a déjà (les articles ajoutés à la main et pas encore achetés restent). Pour ajouter un plat à la semaine en cours : add_to_week.",
    inputSchema: { type: "object", required: ["items"], properties: {
      items: P("array", "Plats de la semaine", { items: { type: "object", required: ["recipe_id", "portions"], properties: { recipe_id: P("string", ""), portions: P("integer", "Portions à manger dans la semaine") } } }),
      meals: P("integer", "Nombre de repas à couvrir (défaut : celui du profil)"), note: P("string", "Un mot d'explication affiché avec la proposition") } } },
  { name: "add_to_list", description: "Ajoute des articles à la liste de courses, hors recettes (dentifrice, pain de mie, jambon…). Ils arrivent dans l'appli à sa prochaine ouverture ; un article déjà dans la liste n'est pas ajouté deux fois.",
    inputSchema: { type: "object", required: ["items"], properties: { items: P("array", "Articles", { items: { type: "object", required: ["name"], properties: {
      name: P("string", "L'article, ex. « Gruyère râpé »"), qty: P("string", "Quantité, ex. « 2 paquets », « 500 g »"), aisle: P("string", "Rayon", { enum: RAYS }) } } }) } } },
  { name: "remove_from_list", description: "Retire des articles de la liste de courses : pas trouvés au magasin, plus envie, déjà achetés ailleurs. Ils passent dans « Pas trouvés », en bas de la liste, d'où la personne peut les remettre (ou toi avec add_to_list), jusqu'à la semaine suivante. Pour adapter la recette à la place : replace_ingredient. Arrive dans l'appli à sa prochaine ouverture.",
    inputSchema: { type: "object", required: ["items"], properties: { items: P("array", "Articles, tels qu'ils apparaissent dans get_week (courses)", { items: { type: "object", required: ["name"], properties: { name: P("string", "L'article") } } }) } } },
  { name: "add_to_week", description: "Ajoute des plats à la semaine en cours, sans la relancer : leurs ingrédients s'ajoutent à la liste de courses (moins ce qu'il y a au placard) et le reste de la liste ne bouge pas (cases cochées comprises). Sans semaine en cours, c'est comme propose_week. Arrive dans l'appli à sa prochaine ouverture.",
    inputSchema: { type: "object", required: ["items"], properties: {
      items: P("array", "Plats à ajouter", { items: { type: "object", required: ["recipe_id", "portions"], properties: { recipe_id: P("string", ""), portions: P("integer", "Portions à ajouter") } } }) } } },
  { name: "add_to_pantry", description: "Ajoute des produits au placard, au frigo ou au congélateur de la personne, par exemple d'après une photo de son frigo ou de ses courses. Ils arrivent dans l'appli à sa prochaine ouverture ; un produit encore dans la liste de courses en sort.",
    inputSchema: { type: "object", required: ["items"], properties: { items: P("array", "Produits", { items: { type: "object", required: ["name"], properties: {
      name: P("string", "Le produit, en clair"), food: P("string", "Clé de l'aliment (list_foods) si c'en est un : c'est ce qui permet aux recettes de le retirer du placard"),
      qty: P("number", "Quantité"), unit: P("string", "g ou pc (pièces, paquets…)", { enum: ["g", "pc"] }),
      storage: P("string", "Où il est rangé : frigo, congel, placard, epices, ou un placard perso (son id ou son nom, voir get_pantry). Défaut : selon l'aliment"), expires: P("string", "Date limite AAAA-MM-JJ, si elle est lisible") } } }) } } },
  { name: "replace_ingredient", description: "Remplace un ingrédient d'une recette (ex. plus de poivrons au magasin) en changeant le moins de choses possible : une variante de la recette est créée (l'originale ne change pas) avec ses calories recalculées et, si la recette est prévue cette semaine, la variante prend sa place et la liste de courses est mise à jour dans l'appli.",
    inputSchema: { type: "object", required: ["recipe_id", "replace", "with"], properties: {
      recipe_id: P("string", "Identifiant de la recette"), replace: P("string", "Clé ou nom de l'ingrédient à remplacer (voir get_recipe)"),
      with: P("string", "Clé ou nom d'un aliment connu (list_foods), ou nom de l'aliment décrit dans new_food"),
      qty: P("number", "Quantité du nouvel aliment pour la recette entière (défaut : la même que l'ancien)"), unit: P("string", "Unité de qty", { enum: UNITS }),
      new_food: P("object", "Si l'aliment est absent de list_foods", NEW_FOOD) } } },
  { name: "read_receipt", description: "Photos d'un ticket de caisse pris dans l'appli (le plus récent pas encore lu si receipt_id est absent), avec la liste de courses pour faire le lien. À lire puis à enregistrer avec save_receipt.",
    inputSchema: { type: "object", properties: { receipt_id: P("string", "Identifiant du ticket (voir la liste renvoyée)") } } },
  { name: "save_receipt", description: "Enregistre la lecture d'un ticket de caisse : chaque ligne avec son prix. Dans l'appli, les prix servent au coût des recettes et les articles achetés vont au placard (sauf to_pantry: false), cochés et rangés dans la liste de courses.",
    inputSchema: { type: "object", required: ["receipt_id", "items"], properties: {
      receipt_id: P("string", ""), store: P("string", "Magasin"), total: P("number", "Total payé (€)"),
      items: P("array", "Lignes du ticket", { items: { type: "object", required: ["name", "price"], properties: {
        name: P("string", "Article, en clair (« Feta AOP 200 g », pas « FETA AOP200G »)"), price: P("number", "Prix payé pour la ligne (€)"),
        food: P("string", "Clé de l'aliment (list_foods) si c'en est un"), grams: P("number", "Poids total acheté en grammes, si connu (sert au prix au gramme)"),
        to_pantry: P("boolean", "false pour ce qui ne se range pas au placard (sac, consigne…). Défaut : true") } } }) } } },
  { name: "set_goals", description: "Change les objectifs quotidiens de la personne.", inputSchema: { type: "object", properties: { kcal: P("number", "kcal par jour"), prot: P("number", "Protéines par jour (g)") } } },
  { name: "log_food", description: "Ajoute au journal quelque chose que la personne dit avoir mangé, et le retire du placard s'il y est (même aliment connu, sinon même nom) : la quantité mangée est retirée d'un produit compté en grammes ou en pièces (estimée d'après les kcal si grams et pieces manquent), une unité d'un produit compté à l'unité, et le produit entier si finished. Un produit sans quantité connue au placard n'est retiré que s'il est fini. Sans produit correspondant, seul le journal change.",
    inputSchema: { type: "object", required: ["name", "kcal"], properties: {
    name: P("string", "Quoi"), kcal: P("number", ""), prot: P("number", "Protéines (g)"), meal: P("string", "Repas", { enum: MEALS }), at: P("string", "Date et heure ISO (défaut : maintenant)"),
    food: P("string", "Clé de l'aliment (list_foods) si c'en est un : aide à le retrouver au placard"), grams: P("number", "Quantité mangée en grammes, si connue ou estimable"),
    pieces: P("number", "Nombre de pièces ou d'unités mangées (2 œufs, 1 yaourt)"), finished: P("boolean", "true si le produit est fini (le paquet, la boîte, le reste) : il sort du placard en entier"),
    from_pantry: P("boolean", "false si ça ne vient pas de chez la personne (restaurant, chez quelqu'un, acheté et mangé dehors) : rien n'est retiré du placard. Défaut : true"),
    place: P("string", "Où était ce qui a été mangé, si la personne le dit (ex. un placard perso « Bureau ») : il est retiré de là. Défaut : la maison d'abord") } } },
  { name: "remove_from_pantry", description: "Retire des produits du placard, du frigo ou du congélateur : fini, jeté, périmé, donné, ou mangé sans être noté au journal (pour un repas, log_food le retire déjà). Avec grams ou pieces, seule cette quantité est retirée ; sinon le produit sort en entier. Le changement arrive dans l'appli à sa prochaine ouverture.",
    inputSchema: { type: "object", required: ["items"], properties: { items: P("array", "Produits", { items: { type: "object", required: ["name"], properties: {
      name: P("string", "Le produit, tel qu'il apparaît dans get_pantry"), food: P("string", "Clé de l'aliment (cle dans get_pantry, ou list_foods)"),
      grams: P("number", "Quantité à retirer en grammes (défaut : tout)"), pieces: P("number", "Nombre de pièces ou d'unités à retirer (défaut : tout)") } } }),
      place: P("string", "Seulement dans ce lieu (frigo, placard, un placard perso…). Défaut : la maison d'abord") } } },
  { name: "manage_place", description: "Crée, modifie, vide ou supprime un placard perso (bureau, cave, frigo du garage…), à côté du frigo, du congélateur, du placard et des épices qui, eux, ne changent pas. Un placard « pas à la maison » (at_home: false) ne compte ni pour la liste de courses ni pour les recettes faisables. Pour le remplir : add_to_pantry avec storage ; pour y déplacer ce qu'il y a déjà : move_in_pantry. Arrive dans l'appli à sa prochaine ouverture.",
    inputSchema: { type: "object", required: ["action"], properties: {
      action: P("string", "create : nouveau placard ; update : nom, emoji ou at_home ; empty : retire tous ses produits ; delete : le supprime, ses produits vont dans move_to", { enum: ["create", "update", "empty", "delete"] }),
      place: P("string", "Le placard perso visé (id ou nom, voir get_pantry) ; pas pour create"), name: P("string", "Nom (create, ou nouveau nom pour update)"),
      emoji: P("string", "Un emoji"), at_home: P("boolean", "false si le placard n'est pas chez la personne (bureau, voiture…). Défaut à la création : true"),
      move_to: P("string", "delete : où vont ses produits (frigo, placard… ou un autre placard perso). Défaut : placard. Pour les jeter, empty d'abord") } } },
  { name: "move_in_pantry", description: "Déplace des produits d'un lieu à un autre : la personne emporte 2 bananes et des amandes au bureau, sort quelque chose du congélateur… Avec grams ou pieces, seule cette quantité part ; sinon le produit entier. Arrive dans l'appli à sa prochaine ouverture.",
    inputSchema: { type: "object", required: ["items", "to"], properties: {
      to: P("string", "Où ils vont : frigo, congel, placard, epices, ou un placard perso (id ou nom)"), from: P("string", "D'où ils viennent (défaut : la maison d'abord)"),
      items: P("array", "Produits", { items: { type: "object", required: ["name"], properties: {
        name: P("string", "Le produit, tel qu'il apparaît dans get_pantry"), food: P("string", "Clé de l'aliment (cle dans get_pantry, ou list_foods)"),
        grams: P("number", "Quantité à déplacer en grammes (défaut : tout)"), pieces: P("number", "Nombre de pièces ou d'unités à déplacer (défaut : tout)") } } }) } } }
];

// Le produit du placard (copie envoyée par l'appli) qui correspond à un nom ou une clé ; l'appli refait la même recherche sur ses données à jour
const normTxt = s => norm(s).replace(/[^a-z0-9]+/g, " ").trim();
function keyOfName(nom, foods) {
  const n = ` ${normTxt(nom)} `; let best = null, len = 0;
  for (const [k, a] of Object.entries({ ...AL, ...foods })) for (const x of [a.n, a.np]) {
    const y = normTxt(x); if (y.length >= 3 && y.length > len && n.includes(` ${y} `)) { best = k; len = y.length; }
  }
  return best;
}
const singTxt = s => normTxt(s).replace(/([a-z]{3,})[sx]\b/g, "$1");
function pantryHit(V, name, key, loc) {
  const foods = V.foods || {}, k = key && (AL[key] || foods[key]) ? key : keyOfName(name, foods), n = ` ${singTxt(name)} `;
  return (V.pantry || []).find(p => (!loc || p.lieu === loc) && ((k && (p.cle || keyOfName(p.nom, foods)) === k) || (() => { const m = singTxt(p.nom); return m.length >= 3 && (n.includes(` ${m} `) || ` ${m} `.includes(n)); })()));
}
// Les lieux : les 4 de base, et les placards perso (copie de l'appli + ceux créés, modifiés ou supprimés depuis, en attente dans l'inbox)
// Sans prototype : « constructor » ou « toString » donnés comme lieu ne doivent rien trouver
const LOC_NAMES = Object.assign(Object.create(null), { frigo: "Frigo", congel: "Congélateur", placard: "Placard", epices: "Épices" });
const LOC_ALIAS = Object.assign(Object.create(null), { frigidaire: "frigo", refrigerateur: "frigo", congelateur: "congel", epice: "epices" });
async function placesOf(env, uh, V) {
  const list = (V.places || []).map(p => ({ ...p }));
  const { results } = await env.DB.prepare("SELECT data FROM inbox WHERE uh = ? AND kind = 'place' ORDER BY id").bind(uh).all();
  for (const d of results.map(x => JSON.parse(x.data))) {
    const p = list.find(x => x.id === d.id);
    if (d.op === "create" && !p) list.push({ id: d.id, nom: d.nom, emoji: d.e, a_la_maison: !d.away });
    else if (d.op === "update" && p) Object.assign(p, d.nom ? { nom: d.nom } : {}, d.e ? { emoji: d.e } : {}, typeof d.away === "boolean" ? { a_la_maison: !d.away } : {});
    else if (d.op === "delete" && p) list.splice(list.indexOf(p), 1);
  }
  return list;
}
// Un lieu donné par l'assistant (clé, id ou nom) → sa clé ; null si inconnu
function resolveLoc(s, places) {
  const t = normTxt(s); if (!t) return null;
  if (LOC_NAMES[s]) return s;
  const base = Object.keys(LOC_NAMES).find(k => normTxt(LOC_NAMES[k]) === t) || LOC_ALIAS[t] || LOC_ALIAS[t.replace(/s$/, "")];
  if (base) return base;
  const p = places.find(x => x.id === s || normTxt(x.nom) === t);
  return p ? p.id : null;
}
const locsTxt = places => [...Object.keys(LOC_NAMES), ...places.map(p => `${p.nom} (${p.id})`)].join(", ");
// Ce qui est mangé est ce produit lui-même, pas un plat qui en contient (même règle que l'appli)
const bareTxt = s => ` ${singTxt(s).replace(/\b\d+\b/g, " ").replace(/\s+/g, " ").trim()} `;
const eatsWhole = (name, p) => bareTxt(name).trim().length >= 3 && bareTxt(p.nom).includes(bareTxt(name));
const qtyOf = a => ({ ...(+a.grams > 0 ? { g: Math.round(+a.grams) } : {}), ...(+a.pieces > 0 ? { pc: Math.round(+a.pieces * 10) / 10 } : {}) });

const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
function ingText(g, extra) {
  if (!Array.isArray(g)) return g;
  const a = AL[g[2]] || extra[g[2]] || {}, u = { g: "g", pc: "", cc: "c. à c.", cs: "c. à s." }[g[1]];
  return `${g[0]} ${u} ${g[0] > 1 && g[1] === "pc" && a.np || a.n || g[2]}`.replace(/\s+/g, " ");
}
const summary = (id, r, source, note) => ({ id, nom: r.nom, source, types: r.types || ["proteine", "legumes", "feculent"], portions: r.n || 1, temps: r.temps,
  kcal_portion: r.kcal, prot_portion: r.prot, ...(note ? { note_perso: note } : {}) });

async function callTool(env, uh, name, a) {
  const u = await env.DB.prepare("SELECT view, updated FROM users WHERE uh = ?").bind(uh).first();
  if (!u) throw new Error("Aucune donnée pour ce lien. Dans l'appli : ⚙️ > Connecter un assistant, puis « Activer ». Si le code a été renouvelé, ce lien n'est plus valable.");
  const V = JSON.parse(u.view || "{}"), mine = V.myRecipes || {}, foods = V.foods || {};
  const pending = async () => {
    const { results } = await env.DB.prepare("SELECT data FROM inbox WHERE uh = ? AND kind = 'recipe'").bind(uh).all();
    return Object.fromEntries(results.map(x => JSON.parse(x.data)).map(d => [d.id, d.recipe]));
  };
  const allRecipes = async () => {
    const out = {}, notes = Object.fromEntries((V.ratings || []).map(n => [n.id, n]));
    const add = (set, source) => { for (const [id, r] of Object.entries(set)) out[id] ||= { r, source, note: notes[id] }; };
    add(mine, "perso"); add(await pending(), "perso (en attente dans l'appli)"); add(baseRecipes(), "base"); add(await publicRecipes(env), "communauté");
    return out;
  };
  const push = (kind, data) => env.DB.prepare("INSERT INTO inbox (uh, kind, data, created) VALUES (?, ?, ?, ?)").bind(uh, kind, JSON.stringify(data), Date.now()).run();
  // Placards perso : seulement si l'appli de la personne sait les recevoir (sinon le message serait perdu)
  const needFeature = f => { if (!(V.features || []).includes(f)) throw new Error("L'appli de la personne n'est pas encore à jour pour ça : qu'elle l'ouvre une fois avec Internet, puis réessaie."); };
  const needPlaces = () => needFeature("places");
  // Un lieu donné par l'assistant : sa clé, ou une erreur qui liste les lieux connus. Vide → null (défaut de l'outil).
  const locArg = async (s, places) => {
    if (!str(s, 60)) return null;
    const l = resolveLoc(str(s, 60), places); if (!l) throw new Error(`Lieu inconnu : « ${s} ». Lieux : ${locsTxt(places)}. Pour en créer un : manage_place.`);
    if (!LOC_NAMES[l]) needPlaces();
    return l;
  };

  switch (name) {
    case "get_profile": return { derniere_synchro: new Date(u.updated).toISOString(), objectifs: V.goals, favoris: V.favs, notes_des_plats: V.ratings, aujourd_hui: V.today };
    case "get_journal": { const n = Math.min(60, Math.max(1, +a.days || 7)); return { objectifs: V.goals, jours: (V.journal || []).slice(0, n) }; }
    case "get_pantry": {
      const places = await placesOf(env, uh, V), named = Object.fromEntries((V.places || []).map(p => [p.id, p.nom]));
      return { placard: (V.pantry || []).map(p => named[p.lieu] ? { ...p, lieu: named[p.lieu], lieu_id: p.lieu } : p), plats_de_cote: V.dishes || [],
        placards_perso: places.map(p => ({ id: p.id, nom: p.nom, emoji: p.emoji, a_la_maison: p.a_la_maison, produits: (V.pantry || []).filter(x => x.lieu === p.id).length })),
        articles_ajoutes_a_la_liste: V.extras || [], recettes_faisables: V.canMake || [] };
    }
    case "get_week": return { semaine: V.week || null, courses: V.shopping || [], pas_trouves: V.missing || [] };
    case "list_foods": {
      const q = norm(a.query), all = { ...AL, ...foods };
      return Object.entries(all).filter(([k, x]) => !q || norm(x.n + " " + k).includes(q))
        .map(([k, x]) => ({ key: k, nom: x.n, kcal_100g: x.k, prot_100g: x.p, ...(x.pc ? { piece_g: x.pc } : {}) }));
    }
    case "search_recipes": {
      const q = norm(a.query).split(/\s+/).filter(Boolean), all = await allRecipes();
      const hit = ({ r }) => { const t = norm(r.nom + " " + r.ingredients.map(g => ingText(g, { ...foods, ...(r.alim || {}) })).join(" ")); return q.every(w => t.includes(w)); };
      return Object.entries(all).filter(([, x]) => hit(x) && (!a.type || (x.r.types || []).includes(a.type))
        && (!a.max_kcal || x.r.kcal <= a.max_kcal) && (!a.min_prot || x.r.prot >= a.min_prot))
        .slice(0, Math.min(100, +a.limit || 40)).map(([id, x]) => summary(id, x.r, x.source, x.note && { etoiles: x.note.stars, tags: x.note.tags, commentaire: x.note.txt }));
    }
    case "get_recipe": {
      const x = (await allRecipes())[a.id]; if (!x) throw new Error("recette inconnue : " + a.id);
      const r = x.r, extra = { ...foods, ...(r.alim || {}) };
      return { ...summary(a.id, r, x.source, x.note), ingredients: r.ingredients.map(g => ingText(g, extra)), etapes: r.etapes.map(e => typeof e === "string" ? e : `${e.t} (${e.min} min)`), ...(r.lien ? { lien: r.lien } : {}) };
    }
    case "create_recipe": {
      const alim = {}, byName = {};
      for (const [k, x] of Object.entries({ ...AL, ...foods })) { byName[norm(x.n)] = k; if (x.np) byName[norm(x.np)] = k; }
      for (const f of a.new_foods || []) {
        const k = rid("a");
        alim[k] = cleanAlim({ n: f.name, np: f.plural, k: f.kcal_100g, p: f.prot_100g, pc: f.piece_g, loc: f.storage, ray: f.aisle, e: f.emoji });
        byName[norm(f.name)] = k;
      }
      const ingredients = (a.ingredients || []).map(g => {
        const k = AL[g.food] || foods[g.food] ? g.food : byName[norm(g.food)];
        if (k && +g.qty > 0) { if (foods[k]) alim[k] ||= foods[k]; return [+g.qty, UNITS.includes(g.unit) ? g.unit : "g", k]; }
        if (+g.qty > 0 && !k) throw new Error(`Aliment inconnu : « ${g.food} ». Utilise une clé de list_foods ou décris-le dans new_foods.`);
        return str(g.food, 200);
      });
      const used = Object.fromEntries(Object.entries(alim).filter(([k]) => ingredients.some(g => Array.isArray(g) && g[2] === k)));
      const recipe = cleanRecipe({ nom: a.name, emoji: a.emoji, n: a.servings, temps: a.time, types: a.types, ingredients, alim: used,
        etapes: (a.steps || []).map(s => typeof s === "string" ? s : { t: s.text, min: s.timer_min }) });
      const id = rid("r");
      if (a.share) await publish(env, uh, "mcp:" + uh.slice(0, 16), id, recipe);
      await push("recipe", { id, recipe, shared: !!a.share });
      return { id, ...summary(id, recipe, "perso"), message: "Recette envoyée : elle apparaîtra dans l'appli à sa prochaine ouverture." + (a.share ? " Elle est aussi publiée dans le catalogue public." : "") };
    }
    case "propose_week": {
      const all = await allRecipes(), items = (a.items || []).map(i => ({ recette: str(i.recipe_id, 40), n: Math.min(60, Math.max(1, Math.round(+i.portions || 1))) }));
      if (!items.length) throw new Error("items est vide");
      const bad = items.filter(i => !all[i.recette]).map(i => i.recette);
      if (bad.length) throw new Error("recettes inconnues : " + bad.join(", "));
      // Les recettes de la communauté voyagent avec la proposition : l'appli les a peut-être pas encore en cache
      const recipes = Object.fromEntries(items.filter(i => all[i.recette].source === "communauté").map(i => [i.recette, all[i.recette].r]));
      await push("week", { items, goal: +a.meals > 0 ? Math.round(+a.meals) : null, note: str(a.note, 1000), recipes });
      const tot = items.reduce((s, i) => ({ k: s.k + (all[i.recette].r.kcal || 0) * i.n, p: s.p + (all[i.recette].r.prot || 0) * i.n }), { k: 0, p: 0 });
      return { message: "Semaine lancée à la prochaine ouverture de l'appli : elle remplace la semaine en cours, la liste de courses est recalculée (moins ce qu'il y a au placard) ; les articles ajoutés à la main et pas encore achetés restent.", plats: items.map(i => `${i.n} × ${all[i.recette].r.nom}`), total_kcal: tot.k, total_prot: tot.p };
    }
    case "add_to_week": {
      needFeature("weekadd");
      const all = await allRecipes(), items = (a.items || []).map(i => ({ recette: str(i.recipe_id, 40), n: Math.min(60, Math.max(1, Math.round(+i.portions || 1))) }));
      if (!items.length) throw new Error("items est vide");
      const bad = items.filter(i => !all[i.recette]).map(i => i.recette);
      if (bad.length) throw new Error("recettes inconnues : " + bad.join(", "));
      const recipes = Object.fromEntries(items.filter(i => all[i.recette].source === "communauté").map(i => [i.recette, all[i.recette].r]));
      await push("weekadd", { items, recipes });
      return { message: "Ajouté à la semaine en cours à la prochaine ouverture de l'appli ; la liste de courses se met à jour.", plats: items.map(i => `${i.n} × ${all[i.recette].r.nom}`) };
    }
    case "remove_from_list": {
      needFeature("unlist");
      const items = (Array.isArray(a.items) ? a.items : []).slice(0, 60).map(i => str(i && (i.name ?? i), 80)).filter(Boolean);
      if (!items.length) throw new Error("items est vide");
      await push("unlist", { items });
      // Ce qui est dans la dernière copie de la liste (l'appli refait la recherche sur sa liste à jour)
      const listed = [...(V.shopping || []).flatMap(r => r.articles || []), ...(V.extras || []).filter(x => !x.achete && !x.pas_trouve).map(x => x.nom)].map(x => String(x).split(" : ")[0]);
      const hit = nom => { const n = ` ${singTxt(nom)} `; return listed.find(x => normTxt(x) === normTxt(nom)) || listed.find(x => { const m = ` ${singTxt(x)} `; return m.trim().length >= 3 && (n.includes(m) || m.includes(n)); }); };
      return { message: "Envoyé : retiré de la liste à la prochaine ouverture de l'appli.", trouves: items.map(hit).filter(Boolean), introuvables: items.filter(n => !hit(n)) };
    }
    case "add_to_list": {
      const items = (Array.isArray(a.items) ? a.items : []).slice(0, 40).map(i => ({ nom: str(i && i.name, 80), qte: str(i && i.qty, 40), rayon: RAYS.includes(i && i.aisle) ? i.aisle : "Divers" })).filter(i => i.nom);
      if (!items.length) throw new Error("items est vide");
      await push("items", { items });
      return { message: "Ajouté à la liste de courses : visible à la prochaine ouverture de l'appli.", articles: items.map(i => i.nom + (i.qte ? " : " + i.qte : "")) };
    }
    case "add_to_pantry": {
      const places = await placesOf(env, uh, V), raw = (Array.isArray(a.items) ? a.items : []).slice(0, 60), locs = [];
      for (const i of raw) locs.push(await locArg(i && i.storage, places));
      const items = raw.map((i, n) => ({ nom: str(i && i.name, 80),
        ...(i.food && (AL[i.food] || foods[i.food]) ? { k: i.food } : {}), ...(+i.qty > 0 ? { q: Math.round(+i.qty * 100) / 100, u: i.unit === "pc" ? "pc" : "g" } : {}),
        ...(locs[n] ? { loc: locs[n] } : {}), ...(/^\d{4}-\d{2}-\d{2}$/.test(i.expires || "") ? { exp: i.expires } : {}) })).filter(i => i.nom);
      if (!items.length) throw new Error("items est vide");
      await push("pantry", { items });
      return { message: "Ajouté au placard : visible à la prochaine ouverture de l'appli.", produits: items.map(i => i.nom) };
    }
    case "replace_ingredient": {
      const x = (await allRecipes())[a.recipe_id]; if (!x) throw new Error("recette inconnue : " + a.recipe_id);
      const r = x.r, known = { ...foods, ...(r.alim || {}) }, food = k => AL[k] || known[k];
      const nameOf = (k, n = 1) => { const f = food(k) || {}; return n > 1 && f.np || f.n || k; };
      // L'ingrédient à remplacer : par sa clé, sinon par son nom
      const q = norm(a.replace), ings = r.ingredients.filter(Array.isArray);
      const old = ings.find(g => g[2] === a.replace) || ings.find(g => [food(g[2]) && food(g[2]).n, food(g[2]) && food(g[2]).np].some(n => n && norm(n) === q))
        || ings.find(g => norm(nameOf(g[2])).includes(q) || q.includes(norm(nameOf(g[2]))));
      if (!old) throw new Error(`« ${a.replace} » n'est pas dans la recette. Ingrédients : ${ings.map(g => g[2] + " (" + nameOf(g[2]) + ")").join(", ")}`);
      // Le nouvel aliment : connu, ou décrit dans new_food
      const alim = { ...(r.alim || {}) };
      let to = food(a.with) ? a.with : null;
      if (!to) for (const [k, f] of Object.entries({ ...AL, ...known })) if (norm(f.n) === norm(a.with) || f.np && norm(f.np) === norm(a.with)) { to = k; break; }
      if (!to && a.new_food) { const f = a.new_food; to = rid("a"); alim[to] = cleanAlim({ n: f.name, np: f.plural, k: f.kcal_100g, p: f.prot_100g, pc: f.piece_g, loc: f.storage, ray: f.aisle, e: f.emoji }); }
      if (!to) throw new Error(`Aliment inconnu : « ${a.with} ». Utilise une clé de list_foods ou décris-le dans new_food.`);
      if (!AL[to] && !alim[to]) alim[to] = known[to];
      // Quantité : celle donnée, sinon la même (en pièces si les deux se comptent en pièces, sinon au même poids)
      const nf = AL[to] || alim[to], of = food(old[2]) || {};
      let ing;
      if (+a.qty > 0) ing = [Math.round(+a.qty * 100) / 100, UNITS.includes(a.unit) ? a.unit : "g", to];
      else if (old[1] !== "pc" || nf.pc) ing = [old[0], old[1], to];
      else ing = [Math.round(old[0] * (of.pc || 100)), "g", to];
      // Le texte change le moins possible : le nom de l'ancien aliment devient celui du nouveau dans le titre et les étapes
      // On essaie le nom entier, puis de plus en plus court (« poivrons surgelés en lamelles » → « poivrons surgelés » → « poivrons »),
      // tant qu'aucun autre ingrédient de la recette ne porte aussi ce mot
      const others = ings.filter(g => g !== old).map(g => norm([(food(g[2]) || {}).n, (food(g[2]) || {}).np].join(" ")));
      const forms = [];
      for (const [o, n] of [[of.np, nf.np || nf.n], [of.n, nf.n]]) if (o) {
        const w = o.split(/\s+/);
        for (let i = w.length; i > 0; i--) { const f = w.slice(0, i).join(" "); if (f.length >= 4 && !others.some(x => x.includes(norm(f)))) forms.push([f, n]); }
      }
      forms.sort((x, y) => y[0].length - x[0].length);
      const swapTxt = t => {
        for (const [o, n] of forms) {
          const re = new RegExp(`(^|[^\\p{L}])(${o.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?=[^\\p{L}]|$)`, "giu");
          if (re.test(t)) return t.replace(re, (m0, pre, w) => pre + (w[0] === w[0].toUpperCase() ? n[0].toUpperCase() + n.slice(1) : n));
        }
        return t;
      };
      const nom0 = swapTxt(r.nom), nom = nom0 !== r.nom ? nom0 : `${r.nom} · avec ${nf.n}`;
      const ingredients = r.ingredients.map(g => g === old ? ing : g);
      const used = Object.fromEntries(Object.entries(alim).filter(([k]) => ingredients.some(g => Array.isArray(g) && g[2] === k)));
      const recipe = cleanRecipe({ ...r, nom, ingredients, alim: used, etapes: r.etapes.map(e => typeof e === "string" ? swapTxt(e) : { ...e, t: swapTxt(e.t) }) });
      const id = rid("r"), label = `${nameOf(old[2])} → ${nf.n}`;
      await push("swap", { from: a.recipe_id, id, recipe, label });
      return { id, nom: recipe.nom, changement: label, ingredient: ingText(ing, alim), avant: { kcal_portion: r.kcal ?? nutrition(r, known).kcal, prot_portion: r.prot ?? nutrition(r, known).prot },
        apres: { kcal_portion: recipe.kcal, prot_portion: recipe.prot },
        message: "Variante envoyée : à la prochaine ouverture de l'appli, elle remplace l'originale dans la semaine (si elle y est) et la liste de courses se met à jour." };
    }
    case "read_receipt": {
      const { results } = await env.DB.prepare("SELECT id, n, at FROM receipts WHERE uh = ? ORDER BY created").bind(uh).all();
      if (!results.length) throw new Error("Aucune photo de ticket en attente. Dans l'appli : 🧾 Tickets › ＋ Nouveau ticket › 📸, puis Enregistrer (avec « Connecter un assistant » activé).");
      const tickets = {}; for (const t of results) (tickets[t.id] ||= { receipt_id: t.id, date: t.at, photos: 0 }).photos++;
      const id = a.receipt_id || results[results.length - 1].id;
      if (!tickets[id]) throw new Error("ticket inconnu : " + id + ". En attente : " + Object.keys(tickets).join(", "));
      const { results: ph } = await env.DB.prepare("SELECT photo FROM receipts WHERE uh = ? AND id = ? ORDER BY n").bind(uh, id).all();
      const info = { receipt_id: id, date: tickets[id].date, tickets_en_attente: Object.values(tickets), liste_de_courses: V.shopping || [], articles_ajoutes_a_la_liste: V.extras || [],
        consigne: "Lis chaque ligne (nom en clair, prix, poids si indiqué, clé list_foods si c'est un aliment connu), puis appelle save_receipt avec ce receipt_id." };
      return { __content: [{ type: "text", text: JSON.stringify(info) }, ...ph.map(p => { const [, mime, data] = p.photo.match(/^data:(image\/\w+);base64,(.*)$/); return { type: "image", mimeType: mime, data }; })] };
    }
    case "save_receipt": {
      const id = str(a.receipt_id, 20);
      if (!/^[a-z0-9]{2,20}$/.test(id)) throw new Error("receipt_id invalide");
      const items = (Array.isArray(a.items) ? a.items : []).slice(0, 150).map(i => ({ nom: str(i && i.name, 80), p: Math.round(Math.max(0, +i.price || 0) * 100) / 100,
        ...(i.food && (AL[i.food] || foods[i.food]) ? { k: i.food } : {}), ...(+i.grams > 0 ? { g: Math.round(+i.grams) } : {}), ...(i.to_pantry === false ? { out: true } : {}) })).filter(i => i.nom);
      if (!items.length) throw new Error("items est vide");
      await push("receipt", { id, store: str(a.store, 60), total: +a.total > 0 ? Math.round(+a.total * 100) / 100 : null, items });
      await env.DB.prepare("DELETE FROM receipts WHERE uh = ? AND id = ?").bind(uh, id).run(); // lu : les photos restent sur le téléphone
      return { message: `Ticket enregistré (${items.length} lignes) : à la prochaine ouverture de l'appli, les prix sont notés et les articles vont au placard.` };
    }
    case "set_goals": {
      const g = { ...(+a.kcal >= 800 && +a.kcal <= 6000 ? { kcalJour: Math.round(+a.kcal) } : {}), ...(+a.prot >= 20 && +a.prot <= 400 ? { protJour: Math.round(+a.prot) } : {}) };
      if (!Object.keys(g).length) throw new Error("donne kcal (800 à 6000) et/ou prot (20 à 400)");
      await push("goals", g); return { message: "Objectifs envoyés à l'appli.", ...g };
    }
    case "log_food": {
      const nom = str(a.name, 120), kcal = Math.round(+a.kcal);
      if (!nom || !(kcal >= 0 && kcal < 10000)) throw new Error("name et kcal sont obligatoires");
      const at = a.at && !isNaN(new Date(a.at)) ? new Date(a.at).toISOString() : new Date().toISOString();
      const out = a.from_pantry === false, k = a.food && (AL[a.food] || foods[a.food]) ? a.food : null;
      const loc = out ? null : await locArg(a.place, await placesOf(env, uh, V)), hit = !out && pantryHit(V, nom, k, loc);
      await push("food", { nom, kcal, prot: Math.max(0, Math.round(+a.prot || 0)), meal: MEALS.includes(a.meal) ? a.meal : null, at,
        ...(k ? { k } : {}), ...qtyOf(a), ...(a.finished === true ? { fin: true } : {}), ...(out ? { out: true } : {}), ...(loc ? { loc } : {}) });
      return { message: "Ajouté : visible dans le journal à la prochaine ouverture de l'appli." + (out ? "" : hit
        ? ` ${(V.places || []).some(x => x.id === hit.lieu) ? `Dans « ${V.places.find(x => x.id === hit.lieu).nom} »` : "Au placard"}, « ${hit.nom} »${hit.quantite ? " (" + hit.quantite + ")" : ""} sera ${a.finished === true ? "retiré en entier"
          : hit.quantite && (+a.grams > 0 || +a.pieces > 0 || eatsWhole(nom, hit)) ? "diminué de ce qui a été mangé"
          : "laissé tel quel : " + (hit.quantite ? "donne grams ou pieces pour retirer la quantité mangée" : "sa quantité est inconnue") + " (finished: true s'il est fini)"}.`
        : " Rien de correspondant dans la dernière copie du placard : rien n'en sera retiré.") };
    }
    case "remove_from_pantry": {
      const items = (Array.isArray(a.items) ? a.items : []).slice(0, 60).map(i => ({ nom: str(i && i.name, 80),
        ...(i && i.food && (AL[i.food] || foods[i.food]) ? { k: i.food } : {}), ...qtyOf(i || {}) })).filter(i => i.nom);
      if (!items.length) throw new Error("items est vide");
      const loc = await locArg(a.place, await placesOf(env, uh, V));
      await push("unpantry", { items, ...(loc ? { loc } : {}) });
      const hits = items.map(i => [i, pantryHit(V, i.nom, i.k, loc)]);
      return { message: "Envoyé : retiré du placard à la prochaine ouverture de l'appli.",
        trouves: hits.filter(([, h]) => h).map(([i, h]) => `${h.nom}${h.quantite ? " (" + h.quantite + ")" : ""} : ${i.g ? i.g + " g retirés" : i.pc ? i.pc + " retiré(s)" : "retiré en entier"}`),
        introuvables: hits.filter(([, h]) => !h).map(([i]) => i.nom) };
    }
    case "manage_place": {
      needPlaces();
      const places = await placesOf(env, uh, V), act = a.action, nom = str(a.name, 40), e = str(a.emoji, 8);
      const taken = (n, id) => resolveLoc(n, places.filter(p => p.id !== id)) || ["frigidaire", "refrigerateur", "congelateur", "epice"].includes(normTxt(n));
      if (act === "create") {
        if (!nom) throw new Error("name est obligatoire pour create");
        const same = places.find(p => normTxt(p.nom) === normTxt(nom));
        if (same) return { id: same.id, message: `Le placard « ${same.nom} » existe déjà : rien de créé.` };
        if (taken(nom)) throw new Error(`« ${nom} » est déjà le nom d'un lieu de base (${Object.values(LOC_NAMES).join(", ")}) : choisis-en un autre.`);
        const id = rid("l"), away = a.at_home === false;
        await push("place", { op: "create", id, nom, e: e || "📦", away });
        return { id, nom, a_la_maison: !away, message: "Placard créé : visible dans l'appli à sa prochaine ouverture. Pour le remplir : add_to_pantry avec storage = cet id (ou son nom)." };
      }
      if (!["update", "empty", "delete"].includes(act)) throw new Error("action : create, update, empty ou delete");
      const id = resolveLoc(str(a.place, 60), places), p = places.find(x => x.id === id);
      if (!p) throw new Error(LOC_NAMES[id] ? `« ${LOC_NAMES[id]} » est un lieu de base : il ne se modifie pas. Placards perso : ${places.map(x => x.nom).join(", ") || "aucun"}.`
        : `Placard perso inconnu : « ${a.place} ». Placards perso : ${places.map(x => `${x.nom} (${x.id})`).join(", ") || "aucun"}.`);
      const n = (V.pantry || []).filter(x => x.lieu === p.id).length;
      if (act === "update") {
        if (nom && taken(nom, p.id)) throw new Error(`« ${nom} » est déjà le nom d'un autre lieu.`);
        const d = { op: "update", id: p.id, ...(nom ? { nom } : {}), ...(e ? { e } : {}), ...(typeof a.at_home === "boolean" ? { away: !a.at_home } : {}) };
        if (Object.keys(d).length === 2) throw new Error("rien à changer : donne name, emoji ou at_home");
        await push("place", d);
        return { id: p.id, message: `Placard « ${p.nom} » modifié à la prochaine ouverture de l'appli.` };
      }
      if (act === "empty") {
        await push("place", { op: "empty", id: p.id });
        return { id: p.id, message: `Placard « ${p.nom} » vidé à la prochaine ouverture de l'appli (${n} produit${n > 1 ? "s" : ""} dans la dernière copie).` };
      }
      const to = await locArg(a.move_to, places) || "placard";
      if (to === p.id) throw new Error("move_to doit être un autre lieu que le placard supprimé");
      await push("place", { op: "delete", id: p.id, to });
      return { message: `Placard « ${p.nom} » supprimé à la prochaine ouverture de l'appli` + (n ? `, ses ${n} produit${n > 1 ? "s" : ""} rangé${n > 1 ? "s" : ""} dans « ${LOC_NAMES[to] || (places.find(x => x.id === to) || {}).nom} ».` : ".") };
    }
    case "move_in_pantry": {
      const places = await placesOf(env, uh, V), to = await locArg(a.to, places);
      if (!to) throw new Error(`to est obligatoire. Lieux : ${locsTxt(places)}`);
      const from = await locArg(a.from, places);
      const items = (Array.isArray(a.items) ? a.items : []).slice(0, 60).map(i => ({ nom: str(i && i.name, 80),
        ...(i && i.food && (AL[i.food] || foods[i.food]) ? { k: i.food } : {}), ...qtyOf(i || {}) })).filter(i => i.nom);
      if (!items.length) throw new Error("items est vide");
      await push("move", { to, ...(from ? { from } : {}), items });
      const hits = items.map(i => [i, pantryHit({ ...V, pantry: (V.pantry || []).filter(p => p.lieu !== to) }, i.nom, i.k, from)]);
      const dest = LOC_NAMES[to] || (places.find(x => x.id === to) || {}).nom;
      return { message: `Envoyé : déplacé vers « ${dest} » à la prochaine ouverture de l'appli.`,
        trouves: hits.filter(([, h]) => h).map(([i, h]) => `${h.nom}${h.quantite ? " (" + h.quantite + ")" : ""} : ${i.g ? i.g + " g" : i.pc ? i.pc : "en entier"}`),
        introuvables: hits.filter(([, h]) => !h).map(([i]) => i.nom) };
    }
  }
  throw new Error("outil inconnu : " + name);
}

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
async function mcpMessage(env, uh, msg) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return { jsonrpc: "2.0", id: msg && msg.id || null, error: { code: -32600, message: "Invalid Request" } };
  if (!("id" in msg)) return null; // notification
  const ok = result => ({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize": {
      const v = (msg.params || {}).protocolVersion;
      return ok({ protocolVersion: VERSIONS.includes(v) ? v : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "courses-recettes", title: "Courses & recettes", version: "1.0.0" }, instructions: INSTRUCTIONS });
    }
    case "ping": return ok({});
    case "tools/list": return ok({ tools: TOOLS });
    case "resources/list": return ok({ resources: [] });
    case "prompts/list": return ok({ prompts: [] });
    case "tools/call": {
      const p = msg.params || {};
      try { const r = await callTool(env, uh, p.name, p.arguments || {}); return ok({ content: r && r.__content || [{ type: "text", text: JSON.stringify(r) }] }); }
      catch (e) { return ok({ content: [{ type: "text", text: "Erreur : " + e.message }], isError: true }); }
    }
  }
  return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } };
}
async function mcp(req, env, uid) {
  if (req.method !== "POST") return new Response("Ce point d'accès MCP n'accepte que POST.", { status: 405, headers: { allow: "POST", ...CORS } });
  if (!uidOk(uid)) return fail(404, "lien invalide");
  let body; try { body = await readBody(req, 200000); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400); }
  const uh = await sha(uid);
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(m => mcpMessage(env, uh, m)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
  }
  const out = await mcpMessage(env, uh, body);
  return out ? json(out) : new Response(null, { status: 202, headers: CORS });
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    try {
      const m = path.match(/^\/mcp\/([^/]+)\/?$/);
      if (m) return await mcp(req, env, m[1]);
      if (path.startsWith("/api/")) return await api(req, env, path);
    } catch (e) { return fail(500, "erreur du serveur : " + e.message); }
    return env.ASSETS.fetch(req);
  }
};
