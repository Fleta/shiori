import { $, el, html, template } from "../dom.js";
import { formatPlaytime } from "../format.js";
import { register, show } from "../router.js";
import { store, subscribe } from "../store.js";
import { call, confirmButton, nameMatches, openDialog, setCover, toast } from "../ui.js";
import { collectionById, collectionList, pickGames } from "../components/collections.js";
import { t } from "../i18n.js";

const TEMPLATE = await template("lists");

const AUTO = [
  ["playing", "Currently Reading"],
  ["finished", "Completed"],
  ["stalled", "On Hold"],
  ["dropped", "Dropped"],
];

const STARTERS = [
  ["Plan to Read", "VNs you want to read next."],
  ["Favorites", "The VNs you love the most."],
  ["Hidden Gems", "Great VNs not enough people talk about."],
  ["All-Time Favorites", "Your top of the top."],
  ["Personal Recommendations", "What you'd recommend to a friend."],
];

const SORTS = {
  manual: null,
  most: (a, b) => b.playtime - a.playtime,
  recent: (a, b) => b.last_played - a.last_played,
  az: (a, b) => a.name.localeCompare(b.name),
  release: (a, b) => (b.released || "").localeCompare(a.released || ""),
};

const SORT_LABELS = [
  ["manual", "Your order"],
  ["most", "Most read"],
  ["recent", "Recent"],
  ["az", "A–Z"],
  ["release", "Release date"],
];

let root;
let games = [];
let open = null;
let sort = "manual";
let dragged = "";

const part = (id) => $(`[data-id="${id}"]`, root);

function unique(list) {
  const best = new Map();
  for (const game of list) {
    const id = game.vndb_id || game.key;
    const kept = best.get(id);
    if (!kept || game.playtime > kept.playtime) {
      best.set(id, game);
    }
  }
  return list.filter((game) => best.get(game.vndb_id || game.key) === game);
}

function membersOf(collection) {
  const order = Array.isArray(collection.order) ? collection.order : [];
  const rank = (game) => {
    const index = order.indexOf(game.key);
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  return unique(games.filter((game) => (game.collections || []).includes(collection.id))).sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
}

function statusMembers(status) {
  return unique(games.filter((game) => game.status === status)).sort(SORTS.most);
}

const countText = (n) => (n === 1 ? t("1 VN") : t("{n} VNs", { n }));

function coverBox(game, extra = "") {
  const box = el("div", { class: `cover ${extra}` });
  setCover(box, { path: game?.cover || "", nsfw: game?.nsfw, label: game?.name || "" });
  return box;
}

function artwork(list, coverKey) {
  const chosen = coverKey ? games.find((game) => game.key === coverKey) : null;
  if (chosen) {
    return el("div", { class: "list-art single" }, coverBox(chosen));
  }
  const shown = list.slice(0, 4);
  if (!shown.length) {
    return el("div", { class: "list-art empty" }, el("span", {}, "+"));
  }
  return el("div", { class: `list-art mosaic n${shown.length}` }, ...shown.map((game) => coverBox(game)));
}

function strip(list, coverKey, size) {
  const chosen = coverKey ? games.find((game) => game.key === coverKey) : null;
  const seen = new Set();
  const shown = [chosen, ...list]
    .filter(Boolean)
    .filter((game) => {
      const id = game.vndb_id || game.key;
      return !seen.has(id) && seen.add(id);
    })
    .slice(0, size);
  const slots = shown.length ? shown.map((game) => coverBox(game)) : [el("div", { class: "cover list-slot" })];
  return el("div", { class: `list-strip n${shown.length || 1}` }, ...slots);
}

function card({ name, description, list, cover, shared, onOpen, compact = false }) {
  const node = el(
    "div",
    { class: `list-card${compact ? " compact" : ""}`, role: "button", tabindex: "0" },
    strip(list, cover, compact ? 3 : 5),
    el(
      "div",
      { class: "list-card-body" },
      el("div", { class: "list-card-name" }, el("b", {}, name), shared ? el("span", { class: "list-public" }, "Public") : null),
      el("span", { class: "muted small-text" }, countText(list.length)),
      description && !compact ? el("p", { class: "list-card-desc muted small-text" }, description) : null,
    ),
  );
  node.onclick = onOpen;
  node.onkeydown = (event) => event.key === "Enter" && onOpen();
  return node;
}

async function createList(name = "", description = "") {
  const id = await editDialog({ name, description, cover: "" }, true);
  if (id) {
    openList({ list: id });
  }
}

async function editDialog(collection, creating = false) {
  const name = el("input", { type: "text", maxlength: 40, placeholder: "Name", value: collection.name || "" });
  const description = el("textarea", { maxlength: 300, rows: 3, placeholder: "What is this list about?" });
  description.value = collection.description || "";
  const members = creating ? [] : membersOf(collection);
  const cover = el(
    "select",
    {},
    el("option", { value: "" }, "Automatic (first covers)"),
    ...members.map((game) => el("option", { value: game.key }, game.name)),
  );
  cover.value = collection.cover || "";
  const shared = el("input", { type: "checkbox" });
  shared.checked = !!collection.public;
  const field = (label, input) => el("label", { class: "list-field" }, el("span", {}, label), input);
  const answer = await openDialog({
    title: creating ? "New list" : "Edit list",
    body: el(
      "div",
      { class: "list-form" },
      field("Name", name),
      field("Description", description),
      creating ? null : field("Cover", cover),
      el(
        "label",
        { class: "list-share" },
        shared,
        el("span", {}, el("b", {}, "Show on my public profile"), el("small", { class: "muted" }, "Only when your profile is public. VNs hidden from your profile stay hidden.")),
      ),
    ),
    actions: [
      { label: "Cancel", kind: "secondary", value: null },
      { label: creating ? "Create" : "Save", value: "save" },
    ],
    onOpen: () => {
      name.focus();
      name.select();
    },
  });
  if (answer !== "save" || !name.value.trim()) {
    return null;
  }
  try {
    return await call("save_collection", {
      id: creating ? null : collection.id,
      name: name.value.trim(),
      description: description.value,
      cover: creating ? "" : cover.value,
      public: shared.checked,
    });
  } catch {
    return null;
  }
}

function renderOverview() {
  const lists = collectionList();
  part("mine").replaceChildren(
    ...lists.map((collection) =>
      card({
        name: collection.name,
        description: collection.description,
        shared: !!collection.public,
        list: membersOf(collection),
        cover: collection.cover,
        onOpen: () => openList({ list: collection.id }),
      }),
    ),
    (() => {
      const add = el("button", { class: "list-new" }, el("span", {}, "+"), el("b", {}, "New list"));
      add.onclick = () => createList();
      return add;
    })(),
  );

  const taken = new Set(lists.map((collection) => collection.name.toLowerCase()));
  const starters = STARTERS.filter(([name]) => !taken.has(t(name).toLowerCase()) && !taken.has(name.toLowerCase()));
  part("suggest-box").hidden = !starters.length;
  part("suggest").replaceChildren(
    ...starters.map(([name, description]) => {
      const chip = el("button", { class: "chip list-starter" }, `+ ${t(name)}`);
      chip.title = t(description);
      chip.onclick = async () => {
        const id = await call("save_collection", { name: t(name), description: t(description) }).catch(() => null);
        if (id) {
          toast(t("{name} was created.", { name: t(name) }));
        }
      };
      return chip;
    }),
  );

  part("auto").replaceChildren(
    ...AUTO.map(([status, name]) =>
      card({ name: t(name), list: statusMembers(status), onOpen: () => openList({ status }), compact: true }),
    ),
  );
}

function current() {
  if (open?.list) {
    const collection = collectionById(open.list);
    return collection ? { kind: "list", collection, name: collection.name, members: membersOf(collection) } : null;
  }
  if (open?.status) {
    const auto = AUTO.find(([status]) => status === open.status);
    return auto ? { kind: "status", name: t(auto[1]), members: statusMembers(open.status) } : null;
  }
  return null;
}

function renderHero(view) {
  const total = view.members.reduce((sum, game) => sum + game.playtime, 0);
  const actions = [];
  if (view.kind === "list") {
    const add = el("button", { class: "btn" }, "Add VNs");
    add.onclick = () => pickGames(view.collection, games);
    const edit = el("button", { class: "btn secondary" }, "Edit");
    edit.onclick = () => editDialog(view.collection);
    const remove = el("button", { class: "btn secondary danger" });
    confirmButton(remove, "Delete list", async () => {
      await call("delete_collection", { id: view.collection.id });
      toast(t("{name} was deleted. The games are still in your library.", { name: view.collection.name }));
      showOverview();
    });
    actions.push(add, edit, remove);
  } else {
    const library = el("button", { class: "btn secondary" }, "Open in Library");
    library.onclick = () => show("library");
    actions.push(library);
  }
  part("hero").replaceChildren(
    artwork(view.members, view.collection?.cover),
    el(
      "div",
      { class: "list-hero-body" },
      el("h2", {}, view.name, view.collection?.public ? el("span", { class: "list-public" }, "Public") : null),
      view.collection?.description ? el("p", { class: "list-hero-desc" }, view.collection.description) : null,
      el(
        "div",
        { class: "muted small-text" },
        [countText(view.members.length), t("{time} read in total", { time: formatPlaytime(total) })].join("  ·  "),
      ),
      el("div", { class: "row list-hero-actions" }, ...actions),
    ),
  );
}

function renderSort(view) {
  const options = SORT_LABELS.filter(([value]) => value !== "manual" || view.kind === "list");
  if (!options.some(([value]) => value === sort)) {
    sort = options[0][0];
  }
  part("sort").replaceChildren(
    ...options.map(([value, label]) => {
      const button = el("button", { class: sort === value ? "on" : "" }, label);
      button.onclick = () => {
        sort = value;
        renderDetail();
      };
      return button;
    }),
  );
}

async function saveOrder(collection, keys) {
  collection.order = keys;
  renderDetail();
  await call("set_collection_order", { id: collection.id, keys }).catch(() => {});
}

function tile(game, view, reorder) {
  const node = el(
    "div",
    { class: "lib-tile list-tile", role: "button", tabindex: "0", draggable: reorder ? "true" : "false" },
    el("div", { class: "tile-cover" }, coverBox(game)),
    el("div", { class: "name" }, game.name),
    el("div", { class: "muted small-text" }, t("{time} read", { time: formatPlaytime(game.playtime) })),
  );
  node.onclick = () => show("game", { key: game.key });
  node.onkeydown = (event) => event.key === "Enter" && show("game", { key: game.key });

  if (view.kind === "list") {
    const remove = el("button", { class: "list-remove", title: "Remove from this list", "aria-label": "Remove from this list" }, "✕");
    remove.onclick = async (event) => {
      event.stopPropagation();
      await call("set_game_collections", {
        key: game.key,
        ids: (game.collections || []).filter((id) => id !== view.collection.id),
      });
    };
    $(".tile-cover", node).append(remove);
  }

  if (reorder) {
    node.ondragstart = (event) => {
      dragged = game.key;
      node.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
    };
    node.ondragend = () => {
      dragged = "";
      node.classList.remove("dragging");
      root.querySelectorAll(".drop-before").forEach((other) => other.classList.remove("drop-before"));
    };
    node.ondragover = (event) => {
      if (dragged && dragged !== game.key) {
        event.preventDefault();
        node.classList.add("drop-before");
      }
    };
    node.ondragleave = () => node.classList.remove("drop-before");
    node.ondrop = (event) => {
      event.preventDefault();
      node.classList.remove("drop-before");
      if (!dragged || dragged === game.key) {
        return;
      }
      const keys = view.members.map((member) => member.key).filter((key) => key !== dragged);
      keys.splice(keys.indexOf(game.key), 0, dragged);
      saveOrder(view.collection, keys);
    };
  }
  return node;
}

function renderDetail() {
  const view = current();
  if (!view) {
    if (!open?.list) {
      showOverview();
    }
    return;
  }
  renderHero(view);
  renderSort(view);

  const filter = part("filter").value.trim().toLowerCase();
  const status = part("status").value;
  part("status").hidden = view.kind === "status";
  const shown = view.members
    .filter((game) => !filter || nameMatches(game, filter))
    .filter((game) => view.kind === "status" || !status || game.status === status);
  if (SORTS[sort]) {
    shown.sort(SORTS[sort]);
  }
  const reorder = view.kind === "list" && sort === "manual" && !filter && !status && shown.length > 1;
  part("hint").textContent = reorder ? t("Drag the covers to change the order.") : "";

  if (!shown.length) {
    part("vns").className = "lists-vns";
    part("vns").replaceChildren(
      el(
        "div",
        { class: "card lib-empty" },
        view.members.length ? t("Nothing matches.") : view.kind === "list" ? t("This list is empty. Use “Add VNs” to fill it.") : t("Nothing here yet."),
      ),
    );
    return;
  }
  part("vns").className = "lists-vns lib-list view-grid";
  part("vns").replaceChildren(...shown.map((game) => tile(game, view, reorder)));
}

function render() {
  if (open) {
    renderDetail();
  } else {
    renderOverview();
  }
}

function showOverview() {
  open = null;
  part("overview").hidden = false;
  part("detail").hidden = true;
  renderOverview();
}

function openList(params) {
  open = params;
  sort = params.list ? "manual" : "most";
  part("filter").value = "";
  part("status").value = "";
  part("overview").hidden = true;
  part("detail").hidden = false;
  $("#content").scrollTop = 0;
  renderDetail();
}

async function load() {
  games = await call("get_library");
  render();
}

function build(container) {
  root = container;
  root.append(html(TEMPLATE));
  part("new").onclick = () => createList();
  part("back").onclick = showOverview;
  part("filter").oninput = renderDetail;
  part("status").onchange = renderDetail;
  subscribe("library", () => root.classList.contains("active") && load());
  subscribe("settings", () => root.classList.contains("active") && render());
}

async function showLists(params = {}) {
  if (params.list || params.status) {
    open = params;
  } else {
    open = null;
  }
  await load();
  if (open) {
    openList(open);
  } else {
    showOverview();
  }
}

register({
  id: "lists",
  build,
  show: showLists,
  onKey: (event) => event.key === "Escape" && open && showOverview(),
});
