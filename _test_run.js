// Banc d'essai : chargé à la fin d'une copie d'index.html (voir _test.sh), avec un état simulé dans le localStorage.
// État de départ : un repas validé la semaine dernière (ancien format), chili cuisiné la semaine dernière,
// tarte du coloc (6 parts) et chili (2 portions) cuisinés aujourd'hui, un vieux ticket, des pommes de terre et du bœuf au placard.
window.addEventListener("load", () => {
  const out = [], q = s => document.querySelector(s), qa = s => document.querySelectorAll(s), must = (c, m) => { if (!c) throw m; };
  const T = (n, f) => { try { f(); out.push("OK   " + n); } catch (e) { out.push("FAIL " + n + " : " + (e.message || e)); } };
  const semaine = () => { S.tab = "semaine"; render(); };

  T("semaine : une carte par plat cuisiné cette semaine, pas de jour", () => {
    must(qa(".meal").length === 2, "attendu 2 cartes, vu " + qa(".meal").length);
    must(!/Samedi|Dimanche|Mardi/.test(q("#view").textContent), "un nom de jour est affiché");
    must(!/Fini/.test(q("#view").textContent), "un Fini de la semaine passée reste");
  });
  T("ancien repas archivé au journal", () => { must(S.food.some(f => /burger/i.test(f.nom) && f.kcal === 620), "burger pas archivé sous son nom : " + JSON.stringify(S.food)); must(!S.log.length, "log pas vidé"); });
  const slide = (card, v) => { const sl = card.querySelector("input[type=range]"); sl.value = v; sl.dispatchEvent(new Event("input", { bubbles: true })); };
  T("curseur : valider la moitié du chili = 1 portion au journal", () => {
    const card = qa(".meal")[0]; must(card.querySelector(".ok.off"), "Valider visible avant de bouger"); slide(card, 50);
    must(!card.querySelector(".ok.off"), "Valider reste caché"); card.querySelector("[data-ok]").click();
    must(qa(".meal").length === 2, "plat en double : " + qa(".meal").length + " cartes");
    must(S.log.length === 1 && S.log[0].to === 100, "journal : attendu 1 portion, vu " + JSON.stringify(S.log));
    must(/50 % · 550 kcal/.test(q("#view").textContent), "affichage 50 % · 550 kcal absent");
  });
  T("Tout ✓ : fini, une seule carte, puis baisser le curseur corrige le journal", () => {
    q("[data-full]").click(); must(qa(".meal").length === 2 && qa(".meal.fini").length === 1, "pas une seule carte finie");
    const tot = () => S.log.reduce((x, e) => x + e.to - e.from, 0); must(tot() === 200, "attendu 2 portions, vu " + tot());
    q("[data-edit]").click(); const card = qa(".meal")[0]; slide(card, 25); card.querySelector("[data-ok]").click();
    must(tot() === 50, "après baisse à 25 % : attendu 50, vu " + tot());
  });
  T("masquer sans déclarer, puis réafficher", () => {
    const n = qa(".meal").length, logs = S.log.length; q("[data-hide]").click();
    must(qa(".meal").length === n, "masqué dès le 1er appui, sans confirmation"); must(/Masquer/.test(q("[data-hide]").textContent), "pas de question affichée");
    q("[data-hide]").click();
    must(qa(".meal").length === n - 1, "carte toujours là"); must(S.log.length === logs, "a déclaré quelque chose");
    q("#unhide").click(); must(qa(".meal").length === n, "pas réaffichée");
  });
  T("recette faite → apparaît dans la semaine, placard débité", () => {
    const b = stockOf("boeuf"), n = qa(".meal").length; finishCook("burger"); closeSheet(); semaine();
    must(qa(".meal").length === n + 1, "burger absent de la semaine"); must(stockOf("boeuf") < b, "bœuf pas retiré du placard");
  });
  T("repas sans cuisson : journal + placard, puis cuisson sans double retrait", () => {
    const p = stockOf("pdt"); sheetDeclare("frites"); must(q("#dr").value === "frites", "pas présélectionné"); q("#dform").requestSubmit();
    must(S.log.some(e => e.rid === "frites" && !e.ck), "pas déclaré"); const p2 = stockOf("pdt"); must(p2 < p, "pdt pas retirées");
    finishCook("frites"); closeSheet(); must(stockOf("pdt") === p2, "retirées deux fois : " + p2 + " -> " + stockOf("pdt"));
  });
  T("étiquettes multiples : associations sans doublon, changement, filtre", () => {
    must(String(typesOf("poulet_four")) === "proteine" && String(typesOf("chili")) === "proteine,legumineuse,legumes" && String(typesOf("tikka")) === "proteine,legumes,feculent", "étiquettes de base");
    openCook("poulet_four");
    must(q('[data-pair="butternut_pchiches"]') && q('[data-pair="legumes_express"]') && q('[data-pair="riz_nature"]'), "légumes et féculents non proposés avec le poulet");
    must(!q('[data-pair="chili"]') && !q('[data-pair="dahl"]'), "une recette qui contient déjà une protéine est proposée avec le poulet");
    openCook("chili"); must(q('[data-pair="riz_nature"]') && q('[data-pair="legumes_express"]'), "avec le chili : riz facultatif ou légumes en plus");
    must(!q('[data-pair="butternut_pchiches"]') && !q('[data-pair="poulet_four"]'), "avec le chili : pas de doublon de légumineuse ni de viande");
    openCook("legumes_express"); must(q('[data-pair="poulet_four"]') && !q('[data-pair="chili"]'), "avec des légumes seuls : une protéine sans légumes");
    openCook("tikka"); must(!q("[data-pair]"), "un plat qui a tout ne doit rien proposer");
    openCook("riz_nature"); q("#ctype").click(); q('[data-settype="legumes"]').click(); q("#typeok").click();
    must(String(typesOf("riz_nature")) === "legumes,feculent", "étiquettes non changées : " + typesOf("riz_nature"));
    delete S.types.riz_nature; closeCook();
    S.tab = "recettes"; render(); must(q("#newrec"), "bouton d'ajout de recette absent"); q('[data-t="legumineuse"]').click();
    const noms = [...qa("#libl .card b")].map(b => b.textContent); must(noms.length === 3 && noms.some(n => /Chili/.test(n)) && noms.some(n => /Dahl/.test(n)) && noms.some(n => /Butternut/.test(n)), "filtre légumineuse : " + noms.join(", "));
    q('[data-t="legumineuse"]').click(); semaine();
  });
  T("ajouter une recette depuis l'onglet Recettes", () => {
    openRecipeForm(); must(q("#plan.open #rsave"), "formulaire absent"); P.rec.nom = "Plat de papa"; P.rec.types = ["legumes"]; saveRecipe();
    must(!q("#plan.open"), "le formulaire ne se ferme pas"); const id = Object.keys(S.lib).find(k => S.lib[k].nom === "Plat de papa"); must(id && String(typesOf(id)) === "legumes", "recette ou étiquette non enregistrée");
    delete S.lib[id];
  });
  T("plan de la semaine : équilibré sur 15 repas, aliments connus", () => {
    const c = coverage(D.semaine); must(c.prot >= 15 && c.legumes >= 15 && c.viande >= 10 && c.legumineuse >= 5 && c.feculent >= 1, "couverture : " + JSON.stringify(c));
    for (const id of new Set(D.semaine.map(d => d.recette))) {
      const r = getR(id), n = D.semaine.filter(d => d.recette === id).length; must(r, "recette absente : " + id);
      must(n % r.n === 0, id + " : " + n + " portions prévues pour des fournées de " + r.n);
      for (const g of r.ingredients.map(normIng)) if (!g.free) { must(AL[g.k], id + " : aliment inconnu " + g.k); must(gramsOf(g) > 0, id + " : quantité nulle pour " + g.k); }
    }
    const repas = [["poulet_four", "butternut_pchiches"], ["chili", "riz_nature"], ["chili", "legumes_express"], ["dahl"]].map(l => l.reduce((a, id) => ({ k: a.k + getR(id).kcal, p: a.p + getR(id).prot }), { k: 0, p: 0 }));
    for (const m of repas) must(m.k >= 450 && m.k <= 750 && m.p >= 40, "repas hors cible : " + JSON.stringify(repas));
  });
  T("courses : « déjà au placard » retire l'article et l'ajoute au placard, annulable", () => {
    S.tab = "courses"; S.ctab = "liste"; render();
    const n = qa(".row[data-id]").length, row = q(".row[data-id]"), id = row.dataset.id, k = id.replace("g_", ""), st = stockOf(k); must(n > 5, "liste vide");
    must(!q("[data-have]"), "il reste un bouton placard par article (risque d'appui par accident)");
    row.click(); must(S.checked[id] && stockOf(k) === st, "hors mode placard, toucher un article doit seulement le cocher"); q('.row[data-id="' + id + '"]').click();
    q("#havemode").click(); must(/Mode placard/.test(q("#view").textContent) && !q("#ranger"), "mode placard non affiché");
    q('.row[data-id="' + id + '"]').click(); must(qa(".row[data-id]").length === n - 1 && !q('.row[data-id="' + id + '"]'), "article toujours dans la liste");
    must(stockOf(k) > st, "rien ajouté au placard pour " + k); must(/1 article déjà au placard/.test(q("#view").textContent), "rappel absent");
    q("#havemode").click(); must(!/Mode placard/.test(q("#view").textContent) && q("#ranger"), "sortie du mode placard");
    q("#unhave").click(); must(qa(".row[data-id]").length === n && stockOf(k) === st, "annulation incomplète");
    semaine();
  });
  T("courses : retiré du placard avant d'avoir rangé les achats, l'article revient dans la liste ; après, il ne revient pas", () => {
    S.tab = "courses"; S.ctab = "liste"; const stored = S.stored; S.stored = {}; render();
    const n = qa(".row[data-id]").length, id = q(".row[data-id]").dataset.id;
    q("#havemode").click(); q('.row[data-id="' + id + '"]').click(); q("#havemode").click();
    const p = S.pantry.find(x => x.id === S.have[id]); must(p && !q('.row[data-id="' + id + '"]'), "« J'ai déjà » n'a rien mis au placard");
    sheetProduit(p); q("#pdel").click();
    must(!S.pantry.includes(p) && !S.have[id] && q('.row[data-id="' + id + '"]') && qa(".row[data-id]").length === n, "l'article n'est pas revenu dans la liste");
    must(/remis dans la liste/.test(q("#toast").textContent), "message : " + q("#toast").textContent);
    q("#havemode").click(); q('.row[data-id="' + id + '"]').click(); q("#havemode").click();
    S.stored = { autre: true }; // des achats ont été rangés : les courses sont faites
    const p2 = S.pantry.find(x => x.id === S.have[id]); sheetProduit(p2); q("#pdel").click();
    must(!S.pantry.includes(p2) && S.have[id] && !q('.row[data-id="' + id + '"]'), "après les courses, l'article ne doit pas revenir");
    S.have = {}; S.stored = stored; semaine();
  });
  T("remise à zéro : courses et placard vidés, seul le poulet tikka de côté reste", () => {
    must(S.resetId === D.reset && S.pantry.length, "la remise à zéro s'est rejouée alors qu'elle était déjà appliquée");
    const sauve = JSON.stringify(S);
    S.plats = [{ id: "a", nom: "Chili con carne", n: 2, rid: "chili", loc: "congel", at: new Date().toISOString() }, { id: "b", nom: "Lasagnes", n: 1, loc: "frigo", at: new Date().toISOString() }];
    S.checked = { g_riz: true }; S.extras = [{ id: "x1", nom: "Sel", rayon: "Divers" }]; S.have = { g_skyr: "p9" };
    resetStock(D.resetGarde, D.resetAjoute);
    must(!S.pantry.length && !S.extras.length && !Object.keys(S.checked).length && !Object.keys(S.have).length, "placard ou liste non vidés");
    must(S.plats.length === 1 && S.plats[0].rid === "tikka" && S.plats[0].n === 1 && S.plats[0].kcalP === 520, "plats de côté : " + JSON.stringify(S.plats));
    S.plats[0].n = 3; resetStock(D.resetGarde, D.resetAjoute); must(S.plats.length === 1 && S.plats[0].n === 3, "un tikka déjà noté doit être gardé tel quel, sans doublon");
    must(S.plan.courses.flatMap(r => r.items).some(i => i[0] === "g_boeuf" && i[4] === 750), "courses non recalculées sans le stock");
    Object.assign(S, JSON.parse(sauve)); applyPlan();
  });
  T("plat de côté : visible dans la semaine, une portion mangée part au journal", () => {
    S.plats = [{ id: "pc1", nom: "Chili d'avant", emoji: "🌶️", n: 2, kcalP: 550, protP: 45, rid: "zz_ancien", loc: "congel", at: new Date().toISOString() }];
    const f = S.food.length; semaine(); const b = q('[data-eatplat="pc1"]'); must(b, "le plat de côté n'apparaît pas dans la semaine");
    b.click(); must(S.plats[0].n === 1 && S.food.length === f + 1 && S.food[f].kcal === 550, "portion non comptée");
    q('[data-eatplat="pc1"]').click(); must(!S.plats.length && !q("[data-eatplat]"), "le plat fini reste affiché");
    const c = S.cooks[S.cooks.length - 1]; S.plats = [{ id: "pc2", nom: "x", n: 1, rid: c.id, loc: "frigo", at: c.end }]; semaine();
    must(!q('[data-eatplat="pc2"]'), "un plat cuisiné cette semaine apparaît deux fois (carte + plat de côté)"); S.plats = [];
  });
  T("plats de côté corrigés : le chili reste ou est recréé, le tikka part, le placard n'est pas touché", () => {
    const sauve = JSON.stringify(S), stock = S.pantry.length; must(stock, "placard de test vide");
    S.plats = [{ id: "t", nom: "Poulet tikka masala light", n: 1, rid: "tikka", loc: "congel", at: new Date().toISOString() }];
    fixPlats(D.platsFix.garde, D.platsFix.ajoute);
    must(S.plats.length === 1 && S.plats[0].rid === "chili" && S.plats[0].kcalP === 550 && S.plats[0].loc === "congel", "attendu le chili seul : " + JSON.stringify(S.plats));
    must(S.pantry.length === stock, "le placard a été vidé");
    S.plats[0].n = 3; fixPlats(D.platsFix.garde, D.platsFix.ajoute); must(S.plats.length === 1 && S.plats[0].n === 3, "un chili déjà noté doit rester tel quel");
    Object.assign(S, JSON.parse(sauve));
  });
  T("remise à zéro d'une journée : le journal de ce jour est vidé, les autres jours restent", () => {
    const sauve = JSON.stringify(S), auj = dateKey(new Date()), hier = new Date(Date.now() - 864e5).toISOString(), now = new Date().toISOString();
    S.food = [{ nom: "a", kcal: 100, prot: 1, meal: "diner", at: now }, { nom: "b", kcal: 200, prot: 2, meal: "diner", at: hier }];
    S.log = [{ rid: "chili", from: 0, to: 100, at: now }, { rid: "chili", from: 0, to: 100, at: hier }];
    const cuissons = S.cooks.length; resetDay(auj);
    must(dayTotals(auj).k === 0, "il reste des kcal aujourd'hui : " + dayTotals(auj).k);
    must(S.food.length === 1 && S.log.length === 1 && dayTotals(dateKey(new Date(hier))).k > 0, "la veille a été touchée");
    must(S.cooks.length === cuissons, "des cuissons ont été effacées");
    Object.assign(S, JSON.parse(sauve));
  });
  T("portions : pas dans le nom, réglables dans la fiche, quantités et coût qui suivent", () => {
    for (const id of allIds()) must(!/\(\d+ portion/.test(getR(id).nom), "portions dans le nom : " + getR(id).nom);
    must(getR("legumes_express").n === 5, "légumes mijotés : attendu 5 portions par défaut");
    S.tab = "recettes"; render();
    must(/5 portions prévues/.test(q('.card[data-r="poulet_four"]').textContent), "portions prévues absentes de la carte du poulet");
    must(/3 portions prévues \(recette pour 1\)/.test(q('.card[data-r="riz_nature"]').textContent), "riz : " + q('.card[data-r="riz_nature"]').textContent);
    must(/pour 2 portions/.test(q('#libl .card[data-r="tikka"]').textContent), "recette hors plan : portions de la recette absentes");
    delete S.sess.poulet_four; openCook("poulet_four");
    must(/5 portions/.test(q("#cook .portst").textContent) && /900 g/.test(q("#cook .row.ing").textContent), "par défaut : 5 portions, 900 g de poulet");
    const kcal = q("#cook .sumbox b").textContent;
    q('[data-por="-1"]').click(); q('[data-por="-1"]').click();
    must(/3 portions/.test(q("#cook .portst").textContent) && /540 g/.test(q("#cook .row.ing").textContent), "à 3 portions : attendu 540 g, vu " + q("#cook .row.ing").textContent);
    must(q("#cook .sumbox b").textContent === kcal, "les kcal par portion ne doivent pas changer avec le nombre de portions");
    must(!/au lieu de/.test(q("#cook .row.ing").textContent), "une quantité mise à l'échelle est signalée comme modifiée");
    const p = stockOf("poulet"); S.pantry.push({ id: "px", k: "poulet", q: 1000, u: "g", loc: "frigo" }); finishCook("poulet_four"); closeSheet();
    const c = S.cooks[S.cooks.length - 1]; must(c.n === 3 && Math.round(p + 1000 - stockOf("poulet")) === 540, "cuisson : " + c.n + " portions, " + (p + 1000 - stockOf("poulet")) + " g retirés du placard");
    S.cooks.pop(); S.pantry = S.pantry.filter(x => x.id !== "px"); semaine();
  });
  T("ticket converti + prix", () => must(S.tickets[0].v2 && S.prix.boeuf, "conversion ticket"));
  T("liste des tickets", () => { sheetTickets(); must(q("[data-tk]"), "pas de ligne"); closeSheet(); });
  T("journal : repas du jour + édition", () => {
    S.tab = "journal"; render(); const en = q("[data-entry]"); must(en, "aucune entrée");
    sheetEditEntry(en.dataset.entry); must(q("#eok,#fform"), "fiche vide"); closeSheet();
  });
  T("calendrier", () => {
    q(".ringcard").click(); must(qa(".cal-day").length >= 28, "grille"); must(q(".cal-part,.cal-ok"), "aucun jour coloré");
    q(".cal-day").click(); must(J.view === "day", "retour jour");
  });
  T("fiche recette + coût", () => { openCook("chili"); must(q("#finish") && q(".costbox"), "bouton ou coût absent"); closeCook(); });
  T("planificateur + nouvelle recette", () => {
    openPlanner(); must(qa("[data-pit]").length === 6, "une ligne par plat cuisiné"); must(/Légumes 20 \/ 15 ✓/.test(q("#pcover").textContent), "couverture des légumes absente : " + q("#pcover").textContent);
    const pn = qa("[data-pn]")[2]; pn.value = 0; // on retire le chili : les légumes baissent pn.dispatchEvent(new Event("input", { bubbles: true })); must(/Légumes 15 \/ 15 ✓/.test(q("#pcover").textContent), "la couverture ne suit pas : " + q("#pcover").textContent);
    pn.value = 5; pn.dispatchEvent(new Event("input", { bubbles: true }));
    P.rec = newRec(); P.rec.nom = "Test"; P.rec.n = 1; P.rec.ings[0] = { name: "riz", q: "200", u: "g" }; P.view = "recipe"; drawRecipe(); saveRecipe();
    must(Object.values(S.lib).some(r => r.nom === "Test" && r.kcal === 710), "recette non créée ou kcal faux");
  });
  T("courses générées", () => {
    const all = buildCourses(D.semaine).flatMap(r => r.items); must(all.length, "vide");
    must(all.some(i => i[0] === "g_lentc" && i[4] === 400), "lentilles corail : attendu 400 g"); must(all.some(i => i[0] === "g_skyr"), "skyr des petits-déj absent");
    must(!all.some(i => i[0] === "g_pdt"), "pommes de terre dans la liste alors qu'il y en a assez au placard");
  });
  T("plat déjà de côté : pas racheté", () => {
    const sem = [{ recette: "chili" }, { recette: "chili" }], keep = S.plats, k = curIngs("chili", true).find(g => g.k && !g.free).k;
    const qty = () => (buildCourses(sem).flatMap(r => r.items).find(i => i[3] === k) || [])[4] || 0;
    S.plats = []; const sans = qty(); must(sans > 0, `ingrédient ${k} du chili absent sans plat de côté`);
    S.plats = [{ id: "t1", rid: "chili", nom: "Chili", n: 2, loc: "congel", at: new Date().toISOString() }];
    must(qty() === 0, `${k} encore à acheter alors que 2 portions de chili sont au congélateur`);
    S.plats = [{ id: "t2", nom: getR("chili").nom, n: 2, loc: "frigo", at: new Date().toISOString() }]; // plat ajouté à la main, sans rid
    must(qty() === 0, "plat de côté reconnu par son nom ignoré");
    S.plats = keep;
  });
  T("nouvelle semaine", () => {
    window.confirm = () => true; startFromPlan(); must(S.plan && !S.log.length && D.courses.length, "plan non appliqué");
    for (const t of ["courses", "semaine", "recettes", "journal"]) { S.tab = t; render(); }
  });
  T("nouvel aliment", () => { openNewAliment("Mirabelle", () => {}); q("#nk").value = 60; q("#nform").requestSubmit(); must(alimKey("Mirabelle"), "non créé"); });
  T("placard", () => { S.tab = "courses"; S.ctab = "placard"; render(); sheetProduit(null, "frigo"); must(q("#pnew"), "lien aliment absent"); closeSheet(); });
  // Vérifications asynchrones (IndexedDB) : photos d'un plat et export
  document.body.insertAdjacentHTML("beforeend", "<pre id=res></pre>");
  const show = () => { document.querySelector("#res").textContent = out.join(String.fromCharCode(10)); };
  show(); // les résultats synchrones restent visibles même si la suite asynchrone ne finit pas
  // IndexedDB ne répond pas dans Edge sans écran (fichier local, temps virtuel) : on le remplace ici par une mémoire.
  // Le rangement réel des photos sur le téléphone n'est donc PAS couvert par ce banc d'essai.
  const mem = {}; tkPhotos = async k => mem[k] || []; tkSavePhotos = async (k, a) => { mem[k] = a; }; tkDelPhotos = async k => { delete mem[k]; };
  (async () => {
    const A = async (n, f) => { try { await f(); out.push("OK   " + n); } catch (e) { out.push("FAIL " + n + " : " + (e.message || e)); } show(); };
    await A("photo d'un plat : rangée, relue, affichée dans la fiche et dans la semaine", async () => {
      finishCook("riz_nature"); closeSheet(); // une cuisson de cette semaine (la « nouvelle semaine » du test vient de démarrer)
      const c = S.cooks[S.cooks.length - 1]; c.nPhotos = 1; await tkSavePhotos(cookKey(c), ["data:image/gif;base64,R0lGODlhAQABAAAAACw="]);
      must((await tkPhotos(cookKey(c))).length === 1, "photo non relue");
      const wait = () => new Promise(r => setTimeout(r, 300));
      openCook(c.id); await wait(); must(q("#cook .cph img"), "photo absente de la fiche recette"); closeCook();
      delete S.hide; semaine(); await wait(); must(q("#view .cph img"), "photo absente de la carte du plat");
    });
    await A("export JSON : état, recettes, photos", async () => {
      const o = JSON.parse(JSON.stringify(await buildExport(true)));
      must(o.etat.cooks.length && o.recettes.chili && o.aliments.riz && o.plan.length === D.semaine.length, "contenu incomplet");
      must(Object.keys(o.photos).some(k => k.startsWith("cook:")), "photos absentes de l'export");
      must(!(await buildExport(false)).photos, "photos présentes dans l'export sans photos");
    });
    // ---- En ligne (cloud.js) : le banc d'essai coupe le réseau (_test.sh), on vérifie ce qui se passe dans l'appli ----
    await A("réglages : objectifs personnels, résumé envoyé à l'assistant", async () => {
      must(/^[a-z0-9]{26}$/.test(UID), "code personnel absent");
      q("#gear").click(); must(q("#gk") && q("#sassist") && q("#sdata"), "fiche réglages incomplète");
      q("#gk").value = 2300; q("#gsave").click(); must(D.kcalJour === 2300 && S.cfg.kcalJour === 2300, "objectif non enregistré");
      S.tab = "journal"; render(); must(/2300/.test(q("#view").textContent), "objectif absent du journal");
      q(".ringcard [data-goal]").click(); must(q("#gp"), "toucher l'objectif n'ouvre pas sa fiche"); q("#gp").value = 120; q("#gsave").click();
      must(D.protJour === 120 && /120 g/.test(q("#view").textContent) && J.view !== "cal", "objectif protéines non changé depuis le journal");
      const v = JSON.parse(JSON.stringify(buildView()));
      must(v.goals.kcal_par_jour === 2300 && v.week.prevu.length && v.journal.length && Array.isArray(v.pantry) && v.shopping.length, "résumé incomplet : " + Object.keys(v));
      must(!S.sync, "la synchro ne doit pas être active sans accord");
      sheetAssistant(); must(q("#aon") && !q("#murl"), "le lien ne doit apparaître qu'après activation"); closeSheet();
      sheetData(); must(q("#dimp") && q("#dcode"), "fiche données incomplète"); closeSheet();
    });
    await A("assistant : recette, objectifs, repas et semaine (lancée sans validation) arrivent dans l'appli", async () => {
      const rec = { nom: "Tofu brocoli", emoji: "🥦", n: 2, temps: "20 min", types: ["proteine", "legumes"], kcal: 200, prot: 20,
        ingredients: [[200, "g", "atofu"], [300, "g", "brocoli"], "sel"], etapes: ["Dore le tofu."], alim: { atofu: { n: "tofu ferme", k: 140, p: 15, loc: "frigo", e: "🧊", ray: "Crèmerie et frais" } } };
      S.extras.push({ id: "xkeep", nom: "Amandes (bureau)", qte: "200 g", rayon: "Épicerie" }, { id: "xgone", nom: "Lessive", qte: "", rayon: "Divers" }); S.checked.xgone = true;
      handleInbox([{ id: 1, kind: "recipe", data: { id: "rbot1", recipe: rec } }, { id: 2, kind: "goals", data: { protJour: 150 } },
        { id: 3, kind: "food", data: { nom: "Kebab", kcal: 800, prot: 35, meal: null, at: new Date().toISOString() } },
        { id: 4, kind: "week", data: { items: [{ recette: "rbot1", n: 4 }, { recette: "chili", n: 5 }, { recette: "inconnue", n: 2 }], goal: 9, note: "Semaine test" } }]);
      must(S.lib.rbot1 && AL.atofu && S.alim.atofu, "recette ou aliment non reçus");
      must(D.protJour === 150 && D.kcalJour === 2300, "objectifs : " + D.kcalJour + " / " + D.protJour);
      must(S.food.some(f => f.nom === "Kebab" && f.meal), "repas absent du journal");
      must(S.acks.length === 4, "accusés de réception : " + S.acks);
      must(!S.proposal && !q("#pgo2") && D.semaine.length === 9 && S.goal === 9, "semaine non lancée tout de suite : " + D.semaine.length);
      must(D.courses.flatMap(r => r.items).some(i => i[0] === "g_atofu" && i[4] === 400), "courses : tofu absent ou mal compté");
      must(S.extras.some(x => x.id === "xkeep") && !S.extras.some(x => x.id === "xgone"), "articles à la main : " + JSON.stringify(S.extras));
      S.extras = S.extras.filter(x => x.id !== "xkeep");
    });
    await A("assistant : 🔄 (hors ligne : message clair, puis 15 s d'attente) et recette reçue qui glisse", async () => {
      must(q("#sync").hidden, "🔄 visible alors que l'assistant n'est pas connecté");
      S.sync = true; syncBtn(); must(!q("#sync").hidden, "🔄 absent une fois l'assistant connecté");
      lastPull = 0; await pullNow();
      must(/connexion/.test(q("#toast").textContent) && q("#sync").classList.contains("wait"), "hors ligne : " + q("#toast").textContent);
      await pullNow(); must(/réessaie dans 1[45] s/.test(q("#toast").textContent), "attente de 15 s non respectée : " + q("#toast").textContent);
      handleInbox([{ id: 9, kind: "recipe", data: { id: "rbot2", recipe: { nom: "Compote", emoji: "🍏", n: 1, temps: "5 min", types: ["dessert"], ingredients: [[150, "g", "pomme"]], etapes: ["Cuire."] } } }]);
      closeSheet(); S.tab = "recettes"; R.f = "miennes"; render();
      must(q('#libl .card.arrive[data-r="rbot2"]'), "la recette reçue ne glisse pas");
      S.sync = false; syncBtn(); lastPull = 0; R.f = "toutes";
    });
    await A("recettes de la communauté : visibles, filtrables, partage réservé aux siennes", async () => {
      setCatalog({ pubx: { nom: "Gratin partagé", emoji: "🧀", n: 2, temps: "30 min", kcal: 400, prot: 20, ingredients: [[300, "g", "pdt"]], etapes: ["Cuire."] }, chili: { nom: "Faux chili", ingredients: [], etapes: [] } });
      must(getR("pubx") && allIds().includes("pubx") && getR("chili").nom !== "Faux chili", "catalogue mal fusionné");
      S.tab = "recettes"; render(); q('[data-f="pub"]').click();
      must(qa("#libl .card").length === 1 && /Gratin partagé/.test(q("#libl").textContent), "filtre communauté : " + qa("#libl .card").length);
      q('[data-f="miennes"]').click(); must(/Tofu brocoli/.test(q("#libl").textContent) && !/Gratin/.test(q("#libl").textContent), "filtre « les miennes »");
      R.f = "toutes";
      openCook("pubx"); must(!q("#cpub") && /communauté/.test(q("#cook").textContent), "recette d'un autre : pas de bouton de partage"); closeCook();
      openCook("rbot1"); must(q("#cpub"), "ma recette : bouton de partage absent"); closeCook();
      openCook("chili"); must(!q("#cpub"), "recette de base : pas de partage"); closeCook();
      openRecipeForm(); must(q('[data-rf="pub"]'), "case « partager » absente du formulaire"); closePlan();
    });
    await A("assistant : articles hors recette, produits au placard, « avec ce que tu as », variante, ticket lu", async () => {
      const ids = () => groups().flatMap(r => r.items);
      handleInbox([{ id: 20, kind: "items", data: { items: [{ nom: "Dentifrice", qte: "", rayon: "Divers" }, { nom: "Pain de mie", qte: "2 paquets", rayon: "Épicerie" }, { nom: "dentifrice", qte: "", rayon: "Divers" }] } }]);
      must(S.extras.filter(x => /dentifrice/i.test(x.nom)).length === 1, "dentifrice en double ou absent");
      must(S.extras.some(x => x.nom === "Pain de mie" && x.qte === "2 paquets" && x.rayon === "Épicerie"), "pain de mie mal rangé : " + JSON.stringify(S.extras));
      // Une recette à la feta : la feta ajoutée à la main à la liste + des tomates au placard suffisent à la proposer
      handleInbox([{ id: 21, kind: "recipe", data: { id: "rfeta", recipe: { nom: "Salade grecque", emoji: "🥗", n: 2, temps: "10 min", types: ["legumes"],
        ingredients: [[200, "g", "afeta"], [300, "g", "tomate"], [1, "cs", "huile"]], etapes: ["Coupe."], alim: { afeta: { n: "feta", k: 260, p: 14, loc: "frigo", e: "🧀", ray: "Crèmerie et frais" } } } } }]);
      S.extras.push({ id: "xfeta", nom: "Feta AOP", qte: "", rayon: "Crèmerie et frais" });
      handleInbox([{ id: 22, kind: "pantry", data: { items: [{ nom: "Tomates", k: "tomate", q: 4, u: "pc", loc: "frigo" }, { nom: "Confiture", q: 2, exp: "2027-01-01" }] } }]);
      must(S.pantry.some(p => p.k === "tomate") && S.pantry.some(p => p.nom === "Confiture" && p.q === 2 && p.exp === "2027-01-01"), "placard : " + JSON.stringify(S.pantry.slice(-2)));
      must(canMake(20).some(x => x.id === "rfeta" && x.got.includes("afeta") && x.got.includes("tomate")), "salade feta non proposée : " + JSON.stringify(canMake(20)));
      closeSheet(); S.tab = "recettes"; render();
      must(/Avec ce que tu as/.test(q("#view").textContent) && q('#view .card[data-r="rfeta"]'), "section « Avec ce que tu as » absente");
      must(qa('[data-f="pub"]').length === 1 && qa('[data-f="miennes"]').length === 1, "filtres en double");
      // Variante : le chili de la semaine passe au poulet ; seuls bœuf et poulet bougent dans la liste
      const chili = getR("chili"), beef = chili.ingredients.find(g => Array.isArray(g) && g[2] === "boeuf");
      must(beef && D.semaine.some(d => d.recette === "chili"), "pré-requis : chili au bœuf dans la semaine");
      const keep = ids().find(i => i.id !== "g_boeuf" && i.id !== "g_poulet"); S.checked[keep.id] = true;
      const nItems = ids().length;
      handleInbox([{ id: 23, kind: "swap", data: { from: "chili", id: "rchip", label: "bœuf → poulet", recipe: { ...chili, nom: "Chili au poulet", ingredients: chili.ingredients.map(g => g === beef ? [beef[0], "g", "poulet"] : g) } } }]);
      must(!D.semaine.some(d => d.recette === "chili") && D.semaine.some(d => d.recette === "rchip"), "la variante n'a pas pris la place du chili");
      must(!ids().some(i => i.id === "g_boeuf") && ids().some(i => i.id === "g_poulet"), "liste : " + ids().map(i => i.id).join(","));
      must(S.checked[keep.id] && ids().length === nItems, "le reste de la liste a bougé (" + nItems + " → " + ids().length + ")");
      must(S.plan.courses === D.courses, "liste non enregistrée dans le plan");
      // Ticket lu : prix notés, achats au placard (cochés + rangés), le sac ne va pas au placard
      S.tickets.push({ id: "tk1", at: new Date().toISOString(), prices: {}, total: null, nPhotos: 1, v2: true, ai: "sent" });
      const n0 = S.pantry.length;
      handleInbox([{ id: 24, kind: "receipt", data: { id: "tk1", store: "Carrefour", total: 12, items: [{ nom: "Filet de poulet", k: "poulet", p: 7.5, g: 750 }, { nom: "Sac", p: 0.1, out: true }, { nom: "Dentifrice", p: 2 }] } }]);
      const t = S.tickets.find(x => x.id === "tk1"), dent = S.extras.find(x => /dentifrice/i.test(x.nom));
      must(t.ai === "done" && t.store === "Carrefour" && t.total === 12 && Object.keys(t.prices).length === 3, "ticket : " + JSON.stringify(t));
      must(Math.abs(S.prix.poulet - 0.01) < 1e-9, "prix au gramme du poulet : " + S.prix.poulet);
      must(S.pantry.length === n0 + 2 && S.pantry.some(p => p.k === "poulet" && pGrams(p) >= 700) && !S.pantry.some(p => p.nom === "Sac"), "placard : " + JSON.stringify(S.pantry.slice(n0)));
      must(S.checked.g_poulet && S.stored.g_poulet && S.checked[dent.id] && S.stored[dent.id], "articles du ticket pas cochés/rangés");
      handleInbox([{ id: 25, kind: "receipt", data: { id: "tk1", items: [{ nom: "Filet de poulet", k: "poulet", p: 7.5, g: 750 }] } }]);
      must(S.pantry.length === n0 + 2, "ticket relu : poulet rangé deux fois");
      await sheetTicketEdit(t); must(/Lu par ton assistant \(Carrefour\)/.test(q("#sheet").textContent), "statut du ticket absent"); closeSheet();
    });
    await A("ticket : une photo suffit (enregistré et envoyé tout seul, prix à la main repliés), anciens tickets photo envoyés aussi", async () => {
      const cam0 = camInto, f0 = window.fetch, calls = [], wait = async re => { for (let i = 0; i < 40 && !calls.some(c => re.test(c)); i++) await new Promise(r => setTimeout(r, 50)); };
      camInto = async (box, cb) => cb("data:image/jpeg;base64,AAAA");
      window.fetch = async (url, o = {}) => { calls.push((o.method || "GET") + " " + String(url).replace(/^https?:\/\/[^/]+/, "")); return { ok: true, json: async () => ({ ok: true, inbox: [] }) }; };
      S.sync = true;
      try {
        const n0 = S.tickets.length;
        await sheetTicketEdit(null, true);
        await wait(/PUT \/api\/receipts\//);
        const t = S.tickets[S.tickets.length - 1];
        must(S.tickets.length === n0 + 1 && t.nPhotos === 1, "ticket non enregistré dès la photo");
        must(calls.includes(`PUT /api/receipts/${t.id}/0`), "photo non envoyée : " + calls.join(", "));
        await new Promise(r => setTimeout(r, 50));
        must(t.ai === "sent" && /lis mon ticket/.test(q("#tai").textContent), "statut : " + t.ai + " / " + q("#tai").textContent);
        must(!q("#tman").open && q("#tok").textContent === "Terminé" && !q("#tdel").hidden, "fiche après la photo");
        closeSheet();
        // Ticket pris en photo avant l'envoi automatique, sans prix : parti à la synchro suivante
        await tkSavePhotos("told", ["data:image/jpeg;base64,BBBB"]);
        S.tickets.push({ id: "told", at: new Date().toISOString(), prices: {}, total: null, nPhotos: 1, v2: true });
        await cloudSync(); await wait(/PUT \/api\/receipts\/told\/0/);
        must(calls.includes("PUT /api/receipts/told/0") && S.tickets.find(x => x.id === "told").ai === "sent", "ancien ticket photo non envoyé : " + calls.join(", "));
      } finally { camInto = cam0; window.fetch = f0; S.sync = false; closeSheet(); }
    });
    await A("produit scanné : prix relevés par magasin (Open Prices)", async () => {
      const f0 = window.fetch;
      window.fetch = async url => ({ ok: true, json: async () => /prices\.openfoodfacts/.test(url) ? { items: [
        { price: 4.05, currency: "EUR", date: "2026-11-05", location: { osm_name: "Carrefour City", osm_address_city: "Nancy" } },
        { price: 4.2, currency: "EUR", date: "2026-11-01", location: { osm_name: "Carrefour City", osm_address_city: "Nancy" } },
        { price: 9.9, currency: "EUR", date: "2026-10-01", price_per: "KILOGRAM", location: { osm_name: "Lidl", osm_address_city: "Lyon" } }] } : {} });
      try {
        sheetFood({ nom: "Pâte à tartiner", marque: "", k100: 540, p100: 6, code: "3017620422003" });
        await new Promise(r => setTimeout(r, 50));
        const t = q("#oprices").textContent;
        must(/Carrefour City, Nancy/.test(t) && /4,05/.test(t) && !/4,20/.test(t) && /9,90 € \/kg/.test(t), "prix : " + t);
      } finally { window.fetch = f0; closeSheet(); }
    });
    await A("ce qu'on mange sort du placard (assistant et journal), un repas supprimé le remet", async () => {
      S.pantry.push({ id: "tj", k: "jambonb", q: 4, u: "pc", loc: "frigo" }, { id: "ts", nom: "Saucisson", q: 1, u: "x", loc: "placard" },
        { id: "ty", nom: "Yaourts nature", q: 4, u: "x", loc: "frigo" }, { id: "tb", nom: "Biscuits Petit Beurre", q: 1, u: "x", loc: "placard" },
        { id: "tg", k: "ygrec", q: 500, u: "g", loc: "frigo" });
      const qOf = id => (S.pantry.find(p => p.id === id) || { q: 0 }).q, at = () => new Date(Date.now() - Math.random() * 1e6).toISOString();
      handleInbox([{ id: 40, kind: "food", data: { nom: "2 tranches de jambon", k: "jambonb", pc: 2, kcal: 92, prot: 16, at: at() } }]);
      must(qOf("tj") === 2 && S.food[S.food.length - 1].took[0].d === 2, "jambon : " + qOf("tj") + " / " + JSON.stringify(S.food[S.food.length - 1]));
      must(/retiré du placard : tranches de jambon blanc/.test(q("#toast").textContent), "message : " + q("#toast").textContent);
      handleInbox([{ id: 41, kind: "food", data: { nom: "Saucisson", kcal: 200, prot: 12, at: at() } }]);
      must(qOf("ts") === 1 && !S.food[S.food.length - 1].took, "saucisson sans quantité retiré alors qu'il n'est pas fini");
      handleInbox([{ id: 42, kind: "food", data: { nom: "Saucisson", kcal: 100, prot: 6, fin: true, at: at() } }]);
      must(!qOf("ts"), "saucisson fini toujours au placard");
      handleInbox([{ id: 43, kind: "food", data: { nom: "Yaourt nature", kcal: 60, prot: 4, at: at() } }]);
      must(qOf("ty") === 3, "yaourts (×4, un mangé) : " + qOf("ty"));
      handleInbox([{ id: 44, kind: "food", data: { nom: "Yaourt grec", k: "ygrec", g: 150, kcal: 82, prot: 15, at: at() } },
        { id: 45, kind: "food", data: { nom: "yaourt grec 0 %", kcal: 110, prot: 20, at: at() } }]);
      must(qOf("tg") === 150, "yaourt grec (500 g − 150 g − 200 g estimés d'après les kcal) : " + qOf("tg"));
      S.pantry.push({ id: "tk", k: "skyr", q: 1000, u: "g", loc: "frigo" });
      handleInbox([{ id: 49, kind: "food", data: { nom: "Petit-déj skyr-avoine-fruit", kcal: 360, prot: 30, at: at() } }]);
      must(qOf("tk") === 1000, "un plat qui contient du skyr a retiré du skyr sans quantité dite : " + qOf("tk"));
      handleInbox([{ id: 50, kind: "food", data: { nom: "Bol skyr", kcal: 120, prot: 20, k: "skyr", g: 200, at: at() } }]);
      must(qOf("tk") === 800, "quantité dite : " + qOf("tk")); S.pantry = S.pantry.filter(p => p.id !== "tk");
      const n0 = S.pantry.length;
      handleInbox([{ id: 46, kind: "food", data: { nom: "Jambon", kcal: 300, prot: 20, out: true, at: at() } }, { id: 47, kind: "food", data: { nom: "Kebab", kcal: 800, prot: 35, at: at() } }]);
      must(S.pantry.length === n0 && qOf("tj") === 2, "mangé ailleurs ou sans produit au placard : le placard a bougé");
      handleInbox([{ id: 48, kind: "unpantry", data: { items: [{ nom: "Biscuits Petit Beurre" }, { nom: "Ketchup" }, { nom: "Yaourt grec", k: "ygrec", g: 50 }] } }]);
      must(!qOf("tb") && qOf("tg") === 100, "retrait à la main : biscuits " + qOf("tb") + ", yaourt grec " + qOf("tg"));
      must(/pas au placard : Ketchup/.test(q("#toast").textContent), "introuvable non signalé : " + q("#toast").textContent);
      // Dans l'appli : ajout rapide au journal, le produit du placard est proposé ; « Fini » le retire, supprimer le repas le remet
      S.tab = "journal"; J.day = null; render(); openAdd("collation"); sheetQuick();
      q("#qn").value = "Jambon"; q("#qn").dispatchEvent(new Event("input", { bubbles: true }));
      must(/Au placard : .*tranches de jambon blanc/.test(q("#panbox").textContent) && q('#panpick .cur[data-pan="no"]'), "sans kcal, rien à retirer : " + q("#panbox").textContent);
      q("#qk").value = 90; q("#qk").dispatchEvent(new Event("input", { bubbles: true }));
      must(/Retirer ce que je mange \(−2\)/.test(q("#panbox").textContent) && q('#panpick .cur[data-pan="eat"]') && qOf("tj") === 2, "90 kcal de jambon = 2 tranches : " + q("#panbox").textContent);
      q('[data-pan="fin"]').click(); q("#qform").requestSubmit();
      const f = S.food[S.food.length - 1];
      must(f.nom === "Jambon" && !qOf("tj") && f.took && f.took[0].d === 2, "« Fini » n'a pas retiré le jambon : " + JSON.stringify(f));
      const del = q(`[data-delfood="${f.at}"]`); del.click(); del.click();
      must(!S.food.includes(f) && qOf("tj") === 2, "repas supprimé : jambon pas remis (" + qOf("tj") + ")");
      sheetQuick(); q("#qn").value = "Pizza"; q("#qn").dispatchEvent(new Event("input", { bubbles: true }));
      must(!q("#panpick"), "rien au placard : aucun choix ne doit s'afficher"); closeSheet();
      S.pantry = S.pantry.filter(p => !["tj", "ty", "tg"].includes(p.id));
    });
    await A("recette faite : retrouve aussi les produits du placard par leur nom", async () => {
      S.lib.tplac = { nom: "Test placard", emoji: "🧪", n: 2, temps: "5 min", etapes: ["Tout mélanger"],
        ingredients: [[200, "g", "boeuf"], [2, "pc", "oeuf"], [4, "pc", null, "blinis"], [300, "g", null, "lait"], "sel, poivre"] };
      S.pantry.push({ id: "xb", nom: "Bœuf haché 5 % Charal", q: 300, u: "g", loc: "frigo", exp: "2026-01-01" },
        { id: "xp", nom: "Blinis", q: 6, u: "x", loc: "frigo" }, { id: "xo", k: "oeuf", q: 1, u: "x", loc: "frigo" },
        { id: "xc", k: "laitcoco", q: 400, u: "g", loc: "placard" });
      const qOf = id => (S.pantry.find(p => p.id === id) || { q: 0 }).q;
      finishCook("tplac"); const t = q("#sheet").textContent; closeSheet();
      must(qOf("xb") === 100, "bœuf tapé à la main (nom qui désigne l'aliment) : " + qOf("xb"));
      must(qOf("xp") === 2, "blinis (×6, aliment inconnu, 4 utilisés) : " + qOf("xp"));
      must(qOf("xo") === 1, "œufs sans quantité : retirés alors qu'on ne sait pas s'il en reste");
      must(qOf("xc") === 400, "lait de coco pris pour du lait : " + qOf("xc"));
      must(/Retiré du placard : .*bœuf haché 5 % −200 g.*blinis −4/.test(t), "message : " + t);
      S.pantry = S.pantry.filter(p => !["xb", "xp", "xo", "xc"].includes(p.id)); delete S.lib.tplac;
    });
    await A("placards perso : créés, remplis, hors courses s'ils sont ailleurs, mangés, déplacés, vidés, supprimés", async () => {
      const at = new Date().toISOString(), qOf = (loc, k) => S.pantry.filter(p => p.loc === loc && p.k === k).reduce((a, p) => a + p.q, 0);
      const homeBeef = () => S.pantry.filter(p => p.k === "boeuf" && atHome(p)).reduce((a, p) => a + pGrams(p), 0);
      handleInbox([{ id: 40, kind: "place", data: { op: "create", id: "lbur", nom: "Bureau", e: "💼", away: true } },
        { id: 41, kind: "pantry", data: { items: [{ nom: "Amandes", q: 200, u: "g", loc: "lbur" }, { nom: "Bœuf haché", k: "boeuf", q: 300, u: "g", loc: "lbur" }] } },
        { id: 42, kind: "place", data: { op: "create", id: "lbur2", nom: "bureau" } }, { id: 43, kind: "place", data: { op: "create", id: "lfr", nom: "Frigo" } }]);
      must(S.places.length === 1 && S.places[0].away && S.places[0].e === "💼", "placards : " + JSON.stringify(S.places));
      must(S.pantry.filter(p => p.loc === "lbur").length === 2, "pas rangé au bureau : " + JSON.stringify(S.pantry.slice(-2)));
      // Ailleurs : ni dans le stock des courses, ni dans les recettes faisables, ni pris par une recette cuisinée
      must(stockOf("boeuf") === homeBeef() && qOf("lbur", "boeuf") === 300, "le bœuf du bureau compte pour les courses : " + stockOf("boeuf"));
      S.tab = "courses"; S.ctab = "placard"; render();
      must(/Bureau/.test(q(".cab-perso.cab-away").textContent) && /pas à la maison/.test(q(".cab-away").textContent) && q('[data-editplace="lbur"]'), "placard Bureau absent de l'écran");
      // Mangé au bureau : retiré de là ; sans lieu : la maison d'abord
      const beef0 = homeBeef();
      handleInbox([{ id: 44, kind: "food", data: { nom: "Amandes", kcal: 180, prot: 6, g: 30, at, loc: "lbur" } },
        { id: 45, kind: "food", data: { nom: "Bœuf haché", k: "boeuf", kcal: 140, prot: 20, g: 100, at: new Date(Date.now() + 5).toISOString() } }]);
      must(S.pantry.find(p => p.loc === "lbur" && p.nom === "Amandes").q === 170, "amandes du bureau : " + JSON.stringify(S.pantry.filter(p => p.loc === "lbur")));
      must(qOf("lbur", "boeuf") === 300 && homeBeef() === beef0 - 100, `bœuf : bureau ${qOf("lbur", "boeuf")}, maison ${beef0} → ${homeBeef()}`);
      // Déplacer : 2 bananes de la maison au bureau, puis 1 de plus (rejoint les 2)
      S.pantry.push({ id: "hb", k: "banane", q: 5, u: "pc", loc: "placard" });
      handleInbox([{ id: 46, kind: "move", data: { to: "lbur", items: [{ nom: "bananes", k: "banane", pc: 2 }, { nom: "Caviar" }] } }]);
      handleInbox([{ id: 47, kind: "move", data: { to: "lbur", items: [{ nom: "banane", pc: 1 }] } }]);
      must(qOf("placard", "banane") === 2 && qOf("lbur", "banane") === 3 && S.pantry.filter(p => p.loc === "lbur" && p.k === "banane").length === 1, `bananes : maison ${qOf("placard", "banane")}, bureau ${qOf("lbur", "banane")}`);
      // Modifier : à la maison → le bœuf compte de nouveau
      handleInbox([{ id: 48, kind: "place", data: { op: "update", id: "lbur", nom: "Boulot", away: false } }]);
      must(S.places[0].nom === "Boulot" && !S.places[0].away && stockOf("boeuf") === homeBeef() && homeBeef() >= 300, "update : " + JSON.stringify(S.places));
      // Écran : modifier, vider (deux appuis), supprimer (les produits vont au Placard)
      handleInbox([{ id: 49, kind: "place", data: { op: "update", id: "lbur", away: true } }]);
      sheetPlace(placeOf("lbur")); q("#plempty").click();
      must(S.pantry.some(p => p.loc === "lbur"), "vidé dès le premier appui"); q("#plempty").click();
      must(!S.pantry.some(p => p.loc === "lbur") && placeOf("lbur"), "pas vidé : " + JSON.stringify(S.pantry.filter(p => p.loc === "lbur")));
      handleInbox([{ id: 50, kind: "pantry", data: { items: [{ nom: "Barre protéinée", q: 5, u: "pc", loc: "lbur" }] } }]);
      sheetPlace(placeOf("lbur")); q("#pldel").click(); q("#pldel").click();
      must(!S.places.length && S.pantry.some(p => p.nom === "Barre protéinée" && p.loc === "placard"), "supprimer : " + JSON.stringify(S.pantry.slice(-1)));
      // Créer depuis l'écran ; un nom déjà pris est refusé
      sheetPlace(); q("#pln").value = "Placard"; q("#plform").requestSubmit();
      must(!S.places.length && /déjà pris/.test(q("#plerr").textContent), "nom d'un lieu de base accepté");
      q("#pln").value = "Cave"; q("#ple").value = "🍷"; q("#plform").requestSubmit();
      must(S.places.length === 1 && S.places[0].nom === "Cave" && !S.places[0].away && /Cave/.test(q("#view").textContent), "création à l'écran : " + JSON.stringify(S.places));
      must(buildView().places[0].nom === "Cave" && buildView().features.includes("places"), "résumé pour l'assistant sans les placards");
      S.places = []; S.pantry = S.pantry.filter(p => p.id !== "hb" && p.nom !== "Barre protéinée" && p.loc !== "lbur");
    });
    await A("assistant : plat ajouté à la semaine sans tout relancer ; pas trouvé au magasin : retiré de la liste", async () => {
      const items = () => D.courses.flatMap(r => r.items), n0 = D.semaine.length;
      const one = items().find(i => i[3] && i[0] !== "g_brocoli"); S.checked[one[0]] = true;
      S.extras.push({ id: "xam", nom: "Amandes ou noix de cajou nature (bureau)", qte: "200 g", rayon: "Épicerie" });
      handleInbox([{ id: 60, kind: "weekadd", data: { items: [{ recette: "rbot1", n: 2 }, { recette: "inconnue", n: 3 }] } }]);
      must(D.semaine.length === n0 + 2 && S.checked[one[0]] && S.extras.some(x => x.id === "xam"), "ajout : la semaine a été relancée (" + n0 + " → " + D.semaine.length + ")");
      must(items().some(i => i[0] === "g_atofu" && i[4] === 600), "tofu pas recompté : " + JSON.stringify(items().find(i => i[0] === "g_atofu")));
      // Pas trouvé : l'assistant retire le brocoli (article d'une recette) et les amandes (ajoutées à la main)
      handleInbox([{ id: 61, kind: "unlist", data: { items: ["brocoli", "amandes", "caviar"] } }]);
      const ids = () => groups().flatMap(r => r.items).map(i => i.id);
      must(!ids().includes("g_brocoli") && !ids().includes("xam") && S.miss.g_brocoli && S.miss.xam && S.extras.some(x => x.id === "xam"), "pas retirés (ou supprimés) : " + JSON.stringify(S.miss) + " " + JSON.stringify(S.extras));
      must(buildView().missing.some(x => /brocoli/i.test(x)) && !buildView().shopping.some(r => r.articles.some(a => /brocoli/i.test(a))), "résumé pour l'assistant");
      // À l'écran : ✕ sur un article de recette, puis « Remettre »
      S.tab = "courses"; S.ctab = "liste"; render();
      const x = q('[data-miss="g_atofu"]'); must(x, "pas de ✕ sur les articles des recettes"); x.click();
      must(!ids().includes("g_atofu") && /Pas trouvés · 3/.test(q("#view").textContent) && qa("[data-unmiss]").length === 3, "✕ : " + q("#view").textContent.slice(-300));
      // ✕ touché par erreur : remis seul, les autres restent dans « Pas trouvés »
      q('[data-unmiss="g_atofu"]').click();
      must(ids().includes("g_atofu") && !ids().includes("g_brocoli") && qa("[data-unmiss]").length === 2, "« Remettre » d'un article : " + JSON.stringify(S.miss));
      // Un article ajouté à la main n'est plus jamais effacé par ✕ : il se remet aussi
      q('[data-miss="xmx"]') || S.extras.push({ id: "xmx", nom: "Dentifrice test", qte: "", rayon: "Divers" }); render();
      q('[data-miss="xmx"]').click(); must(S.extras.some(x => x.id === "xmx") && !ids().includes("xmx"), "ajout à la main effacé par ✕");
      q('[data-unmiss="xmx"]').click(); must(ids().includes("xmx"), "ajout à la main pas remis");
      // L'assistant redemande un article pas trouvé : il revient, sans doublon
      handleInbox([{ id: 62, kind: "items", data: { items: [{ nom: "Amandes ou noix de cajou nature (bureau)", qte: "200 g", rayon: "Épicerie" }] } }]);
      must(ids().includes("xam") && S.extras.filter(x => /amandes ou noix/i.test(x.nom)).length === 1, "redemandé : " + JSON.stringify(S.extras));
      q("#unmiss") || render(); S.miss.g_atofu = 1; render(); q("#unmiss").click();
      must(ids().includes("g_atofu") && ids().includes("g_brocoli") && !Object.keys(S.miss).length, "« Tout remettre » n'a rien remis");
      S.extras = S.extras.filter(x => !["xmx", "xam"].includes(x.id));
    });
    out.push("FIN"); show();
  })();
});
