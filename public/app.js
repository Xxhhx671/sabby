(function () {
  "use strict";

  var PRICE = 200;
  var PRODUCT_NAME = "sabby.run — CS2";
  var state = {
    user: null,
    cartQty: loadCartQty(),
    account: null,
    authCloseTimer: null,
    cartCloseTimer: null,
    authSuccessTimer: null,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function loadCartQty() {
    try {
      var n = parseInt(window.localStorage.getItem("sabby_cart"), 10);
      return Number.isFinite(n) ? Math.min(10, Math.max(0, n)) : 0;
    } catch (e) {
      return 0;
    }
  }

  function saveCartQty() {
    try {
      window.localStorage.setItem("sabby_cart", String(state.cartQty));
    } catch (e) {
      /* ignore */
    }
  }

  function money(n) {
    return n.toLocaleString("ru-RU") + " ₽";
  }

  function firstLetter(text) {
    return String(text || "S").trim().charAt(0).toUpperCase() || "S";
  }

  function formatDate(ts, withTime) {
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return "—";
    var opts = { day: "2-digit", month: "long", year: "numeric" };
    if (withTime) {
      opts = { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" };
      return d.toLocaleString("ru-RU", opts).replace(",", " ·");
    }
    return d.toLocaleDateString("ru-RU", opts);
  }

  function shortId(id) {
    return String(id || "").slice(0, 12);
  }

  function makeEl(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function toast(message, kind) {
    var wrap = $("toasts");
    if (!wrap) return;
    var node = makeEl("div", "toast" + (kind === "error" ? " toast-error" : ""), message);
    wrap.appendChild(node);
    window.setTimeout(function () {
      node.classList.add("is-leaving");
      window.setTimeout(function () {
        if (node.parentNode) node.parentNode.removeChild(node);
      }, 220);
    }, 3200);
  }

  /* ---------- API ---------- */

  function api(path, options) {
    options = options || {};
    var init = {
      method: options.method || "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: {},
    };
    if (options.body !== undefined) {
      init.headers["content-type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    return fetch(path, init)
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (body) {
            if (!res.ok) {
              var err = new Error((body && body.error) || "Ошибка запроса");
              err.status = res.status;
              err.body = body || {};
              throw err;
            }
            return body || {};
          });
      });
  }

  /* ---------- forms helpers ---------- */

  function setFormMsg(el, message, kind) {
    if (!el) return;
    el.textContent = message || "";
    el.className = "form-msg" + (message ? " is-" + (kind || "error") : "");
  }

  function shake(el) {
    if (!el) return;
    el.classList.remove("is-shaking");
    void el.offsetWidth;
    el.classList.add("is-shaking");
    window.setTimeout(function () {
      el.classList.remove("is-shaking");
    }, 420);
  }

  function setBusy(btn, on) {
    if (!btn) return;
    btn.classList.toggle("is-loading", !!on);
    btn.disabled = !!on;
  }

  /* ---------- header user state ---------- */

  function setUser(user) {
    state.user = user || null;
    var loginBtn = $("loginBtn");
    var registerBtn = $("registerBtn");
    var accountBtn = $("accountBtn");
    var headerNick = $("headerNick");
    var headerAvatar = $("headerAvatar");
    var heroBtn = $("heroAccountBtn");
    var adminTab = $("adminTab");

    if (state.user && state.user.isOwner) {
      if (adminTab) adminTab.hidden = false;
    } else {
      if (adminTab) adminTab.hidden = true;
      var activePanel = document.querySelector(".account-panel:not([hidden])");
      if (activePanel && activePanel.dataset.panel === "admin") {
        setAccountPanel("overview");
      }
    }

    if (state.user) {
      loginBtn.hidden = true;
      registerBtn.hidden = true;
      accountBtn.hidden = false;
      headerNick.textContent = state.user.nick;
      headerAvatar.textContent = firstLetter(state.user.nick);
      if (heroBtn) heroBtn.textContent = "Личный кабинет";
    } else {
      loginBtn.hidden = false;
      registerBtn.hidden = false;
      accountBtn.hidden = true;
      headerNick.textContent = "";
      headerAvatar.textContent = "S";
      if (heroBtn) heroBtn.textContent = "Создать аккаунт";
      state.account = null;
    }
  }

  /* ---------- auth modal ---------- */

  var authModal = $("authModal");
  var authCard = $("authCard");
  var loginForm = $("loginForm");
  var registerForm = $("registerForm");
  var loginMsg = $("loginMsg");
  var registerMsg = $("registerMsg");
  var authTabs = authModal ? authModal.querySelectorAll(".auth-tab") : [];

  function setAuthMode(mode, focus) {
    if (!authCard) return;
    mode = mode === "register" ? "register" : "login";
    authCard.dataset.mode = mode;
    for (var i = 0; i < authTabs.length; i++) {
      var active = authTabs[i].dataset.mode === mode;
      authTabs[i].classList.toggle("is-active", active);
      authTabs[i].setAttribute("aria-selected", active ? "true" : "false");
    }
    loginForm.hidden = mode !== "login";
    registerForm.hidden = mode !== "register";
    setFormMsg(loginMsg, "");
    setFormMsg(registerMsg, "");
    if (focus !== false) {
      var input = (mode === "login" ? loginForm : registerForm).querySelector("input");
      if (input) {
        window.setTimeout(function () {
          input.focus();
        }, 60);
      }
    }
  }

  function resetAuthCard() {
    if (!authCard) return;
    authCard.classList.remove("is-success");
    setBusy(loginForm && loginForm.querySelector(".auth-submit"), false);
    setBusy(registerForm && registerForm.querySelector(".auth-submit"), false);
  }

  function openAuth(mode, message, kind) {
    if (!authModal) return;
    window.clearTimeout(state.authCloseTimer);
    window.clearTimeout(state.authSuccessTimer);
    resetAuthCard();
    setAuthMode(mode || "login", false);
    authModal.hidden = false;
    document.body.classList.add("modal-open");
    window.requestAnimationFrame(function () {
      authModal.classList.add("is-open");
    });
    if (message) {
      setFormMsg((mode || "login") === "register" ? registerMsg : loginMsg, message, kind || "info");
    }
    var input = authCard.querySelector(".auth-form:not([hidden]) input");
    if (input) {
      window.setTimeout(function () {
        input.focus();
      }, 90);
    }
  }

  function closeAuth() {
    if (!authModal || authModal.hidden) return;
    authModal.classList.remove("is-open");
    document.body.classList.remove("modal-open");
    window.clearTimeout(state.authCloseTimer);
    state.authCloseTimer = window.setTimeout(function () {
      authModal.hidden = true;
      resetAuthCard();
    }, 320);
  }

  function showAuthSuccess(title, text) {
    $("authSuccessTitle").textContent = title;
    $("authSuccessText").textContent = text;
    authCard.classList.add("is-success");
  }

  function finishAuth(user, title, text) {
    setUser(user);
    showAuthSuccess(title, text);
    window.clearTimeout(state.authSuccessTimer);
    state.authSuccessTimer = window.setTimeout(function () {
      closeAuth();
      if (location.hash === "#account") {
        if (state.user) openAccount("overview");
      } else {
        toast(user.nick + ", вы в аккаунте");
      }
    }, 1150);
  }

  if (authModal) {
    authModal.addEventListener("click", function (event) {
      if (event.target.closest("[data-auth-close]")) closeAuth();
    });

    for (var t = 0; t < authTabs.length; t++) {
      authTabs[t].addEventListener("click", function () {
        setAuthMode(this.dataset.mode);
      });
    }

    authModal.addEventListener("click", function (event) {
      var link = event.target.closest("[data-mode-link]");
      if (link) setAuthMode(link.dataset.modeLink);
    });

    authModal.querySelectorAll("[data-toggle]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var input = $(btn.dataset.toggle);
        if (!input) return;
        var show = input.type === "password";
        input.type = show ? "text" : "password";
        btn.textContent = show ? "Скрыть" : "Показать";
        btn.setAttribute("aria-label", show ? "Скрыть пароль" : "Показать пароль");
      });
    });

    [loginForm, registerForm].forEach(function (form) {
      if (!form) return;
      form.addEventListener("input", function () {
        setFormMsg(form === loginForm ? loginMsg : registerMsg, "");
      });
    });

    var regPass = $("regPass");
    var strength = $("strength");
    var strengthText = $("strengthText");
    if (regPass && strength) {
      regPass.addEventListener("input", function () {
        var val = regPass.value;
        var score = 0;
        if (val.length > 0) {
          if (val.length >= 6) score = 1;
          if (val.length >= 10) score = 2;
          if (val.length >= 12 || (/[A-Za-zА-Яа-я]/.test(val) && /\d/.test(val) && /[^A-Za-zА-Яа-я0-9]/.test(val))) {
            score = 3;
          }
          strength.dataset.score = String(score);
          strengthText.textContent = ["Слабый", "Средний", "Надёжный"][score - 1] || "Пароль";
        } else {
          delete strength.dataset.score;
          strengthText.textContent = "Пароль";
        }
      });
    }
  }

  if (loginForm) {
    loginForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var email = $("loginEmail").value.trim();
      var password = $("loginPass").value;
      setFormMsg(loginMsg, "");
      if (!email || !password) {
        setFormMsg(loginMsg, "Введите почту и пароль", "error");
        shake(loginForm);
        return;
      }
      var btn = loginForm.querySelector(".auth-submit");
      if (btn.classList.contains("is-loading")) return;
      setBusy(btn, true);
      api("/api/auth/login", { method: "POST", body: { email: email, password: password } })
        .then(function (res) {
          loginForm.reset();
          finishAuth(res.user, "Вы вошли", "Добро пожаловать, " + res.user.nick);
        })
        .catch(function (err) {
          setBusy(btn, false);
          setFormMsg(loginMsg, err.message || "Не удалось войти", "error");
          shake(loginForm);
        });
    });
  }

  if (registerForm) {
    registerForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var nick = $("regNick").value.trim();
      var email = $("regEmail").value.trim();
      var password = $("regPass").value;
      var inviteCode = $("regInvite").value.trim().toUpperCase();
      setFormMsg(registerMsg, "");
      if (!nick || !email || !password) {
        setFormMsg(registerMsg, "Заполните все поля", "error");
        shake(registerForm);
        return;
      }
      if (password.length < 6) {
        setFormMsg(registerMsg, "Пароль: минимум 6 символов", "error");
        shake(registerForm);
        return;
      }
      if (!inviteCode && nick.toLowerCase() !== "owner") {
        setFormMsg(registerMsg, "Введите инвайт-код", "error");
        shake(registerForm);
        return;
      }
      var btn = registerForm.querySelector(".auth-submit");
      if (btn.classList.contains("is-loading")) return;
      setBusy(btn, true);
      api("/api/auth/register", {
        method: "POST",
        body: { nick: nick, email: email, password: password, inviteCode: inviteCode },
      })
        .then(function (res) {
          registerForm.reset();
          if ($("strength")) delete $("strength").dataset.score;
          if ($("strengthText")) $("strengthText").textContent = "Пароль";
          finishAuth(res.user, "Аккаунт создан", "Добро пожаловать, " + res.user.nick);
        })
        .catch(function (err) {
          setBusy(btn, false);
          setFormMsg(registerMsg, err.message || "Не удалось создать аккаунт", "error");
          shake(registerForm);
        });
    });
  }

  /* ---------- cart ---------- */

  var cartLayer = $("cartLayer");
  var cartBtn = $("cartBtn");
  var buyBtn = $("buyBtn");
  var cartMain = $("cartMain");
  var cartSuccess = $("cartSuccess");
  var cartBody = $("cartBody");
  var cartCount = $("cartCount");
  var cartTotal = $("cartTotal");
  var checkoutBtn = $("checkoutBtn");

  function renderCart() {
    if (!cartBody) return;
    var qty = state.cartQty;
    cartCount.textContent = String(qty);
    cartBtn.classList.toggle("has-items", qty > 0);
    cartTotal.textContent = money(qty * PRICE);
    checkoutBtn.disabled = qty < 1;

    cartBody.innerHTML = "";
    if (qty > 0) {
      var item = makeEl("div", "cart-item");
      var info = makeEl("div", "cart-item-info");
      info.appendChild(makeEl("span", "cart-item-name", PRODUCT_NAME));
      info.appendChild(makeEl("span", "cart-item-price", money(PRICE) + " за штуку"));
      var qtyBox = makeEl("div", "qty");
      var minus = makeEl("button", "qty-btn", "−");
      minus.type = "button";
      minus.dataset.step = "-1";
      minus.setAttribute("aria-label", "Убрать одну");
      var value = makeEl("span", "qty-value", String(qty));
      var plus = makeEl("button", "qty-btn", "+");
      plus.type = "button";
      plus.dataset.step = "1";
      plus.setAttribute("aria-label", "Добавить одну");
      qtyBox.appendChild(minus);
      qtyBox.appendChild(value);
      qtyBox.appendChild(plus);
      item.appendChild(info);
      item.appendChild(qtyBox);
      cartBody.appendChild(item);
    } else {
      var empty = makeEl("div", "cart-empty");
      empty.appendChild(makeEl("strong", "", "Корзина пуста"));
      empty.appendChild(makeEl("span", "", "Добавьте тариф CS2, чтобы оформить заявку."));
      var choose = makeEl("button", "btn btn-outline btn-sm", "Выбрать тариф");
      choose.type = "button";
      choose.dataset.cartShop = "1";
      empty.appendChild(choose);
      cartBody.appendChild(empty);
    }
  }

  function resetCartSuccess() {
    if (!cartMain || !cartSuccess) return;
    cartMain.hidden = false;
    cartSuccess.hidden = true;
  }

  function showCartSuccess(order) {
    if (!cartMain || !cartSuccess) return;
    cartMain.hidden = true;
    cartSuccess.hidden = false;
    $("cartSuccessText").textContent =
      "Заявка " +
      shortId(order.id) +
      " · " +
      order.qty +
      " шт. · " +
      money(order.amount) +
      ". Оплата и выдача доступа — вручную.";
  }

  function openCart() {
    if (!cartLayer) return;
    window.clearTimeout(state.cartCloseTimer);
    resetCartSuccess();
    renderCart();
    cartLayer.hidden = false;
    document.body.classList.add("drawer-open");
    window.requestAnimationFrame(function () {
      cartLayer.classList.add("is-open");
    });
  }

  function closeCart() {
    if (!cartLayer || cartLayer.hidden) return;
    cartLayer.classList.remove("is-open");
    document.body.classList.remove("drawer-open");
    window.clearTimeout(state.cartCloseTimer);
    state.cartCloseTimer = window.setTimeout(function () {
      cartLayer.hidden = true;
      resetCartSuccess();
    }, 330);
  }

  function changeQty(delta) {
    state.cartQty = Math.min(10, Math.max(0, state.cartQty + delta));
    saveCartQty();
    renderCart();
  }

  if (buyBtn) {
    buyBtn.addEventListener("click", function () {
      changeQty(1);
      openCart();
      toast("Тариф CS2 добавлен в корзину");
    });
  }

  if (cartBtn) {
    cartBtn.addEventListener("click", function () {
      if (cartLayer.hidden) openCart();
      else closeCart();
    });
  }

  if (cartLayer) {
    cartLayer.addEventListener("click", function (event) {
      if (event.target.closest("[data-cart-close]")) {
        closeCart();
        return;
      }
      var stepBtn = event.target.closest(".qty-btn");
      if (stepBtn) {
        changeQty(Number(stepBtn.dataset.step));
        return;
      }
      if (event.target.closest("[data-cart-shop]")) {
        closeCart();
        goHomeSection("shop");
      }
    });
  }

  if (checkoutBtn) {
    checkoutBtn.addEventListener("click", function () {
      if (state.cartQty < 1) return;
      if (!state.user) {
        closeCart();
        openAuth("login", "Войдите, чтобы оформить заявку", "info");
        return;
      }
      setBusy(checkoutBtn, true);
      api("/api/orders", {
        method: "POST",
        body: { productId: "cs2", qty: state.cartQty },
      })
        .then(function (res) {
          setBusy(checkoutBtn, false);
          state.cartQty = 0;
          saveCartQty();
          renderCart();
          showCartSuccess(res.order);
          toast("Заявка оформлена");
          if (!accountView.hidden) loadAccountData();
        })
        .catch(function (err) {
          setBusy(checkoutBtn, false);
          if (err.status === 401) {
            setUser(null);
            closeCart();
            openAuth("login", "Войдите, чтобы оформить заявку", "info");
            return;
          }
          toast(err.message || "Не удалось оформить заявку", "error");
        });
    });
  }

  var cartToAccount = $("cartToAccount");
  if (cartToAccount) {
    cartToAccount.addEventListener("click", function () {
      closeCart();
      openAccount("orders");
    });
  }
  var cartContinue = $("cartContinue");
  if (cartContinue) {
    cartContinue.addEventListener("click", function () {
      closeCart();
    });
  }

  /* ---------- account ---------- */

  var homeView = $("homeView");
  var accountView = $("accountView");
  var accountTabs = document.querySelectorAll(".account-tab");
  var accountPanels = document.querySelectorAll(".account-panel");

  function setAccountPanel(panel) {
    if (panel === "admin" && !(state.user && state.user.isOwner)) {
      panel = "overview";
    }
    accountTabs.forEach(function (tab) {
      tab.classList.toggle("is-active", tab.dataset.panel === panel);
    });
    accountPanels.forEach(function (section) {
      section.hidden = section.dataset.panel !== panel;
    });
    if (panel === "admin") loadInvites();
  }

  function renderProfile(user) {
    if (!user) return;
    $("profileNick").textContent = user.nick;
    $("profileEmail").textContent = user.email;
    $("profileAvatar").textContent = firstLetter(user.nick);
    $("profileId").textContent = user.id || "—";
    $("profileCreated").textContent = formatDate(user.createdAt);
    var nickInput = $("profileNickInput");
    if (nickInput) nickInput.value = user.nick;
  }

  function renderOrders(orders) {
    var wrap = $("ordersList");
    wrap.innerHTML = "";
    if (!orders.length) {
      wrap.appendChild(makeEl("div", "empty-state", "Заказов пока нет. Оформите заявку в магазине."));
      return;
    }
    orders.forEach(function (order) {
      var card = makeEl("div", "order-card");
      var main = makeEl("div", "order-main");
      main.appendChild(makeEl("div", "order-title", order.product_name || PRODUCT_NAME));
      main.appendChild(
        makeEl(
          "div",
          "order-meta",
          "#" + shortId(order.id) + " · " + formatDate(order.created_at, true) + " · " + order.qty + " шт."
        )
      );
      var side = makeEl("div", "order-side");
      side.appendChild(makeEl("span", "order-amount", money(order.amount)));
      var statusText = order.status === "active" ? "Активен" : "Ожидает оплаты";
      side.appendChild(
        makeEl("span", "badge " + (order.status === "active" ? "badge-ok" : "badge-pending"), statusText)
      );
      card.appendChild(main);
      card.appendChild(side);
      wrap.appendChild(card);
    });
  }

  function renderActivity(activity) {
    var list = $("activityList");
    list.innerHTML = "";
    if (!activity.length) {
      var li = makeEl("li");
      li.appendChild(makeEl("span", "activity-text", "Событий пока нет"));
      list.appendChild(li);
      return;
    }
    activity.forEach(function (item) {
      var li = makeEl("li");
      li.dataset.type = item.type || "";
      var textWrap = makeEl("span", "activity-text");
      textWrap.appendChild(makeEl("span", "activity-dot"));
      textWrap.appendChild(makeEl("span", "", item.text || ""));
      li.appendChild(textWrap);
      li.appendChild(makeEl("span", "activity-time", formatDate(item.created_at, true)));
      list.appendChild(li);
    });
  }

  function renderAccount(data) {
    state.account = data;
    var user = data.user || state.user;
    if (user) {
      setUser(user);
      renderProfile(user);
    }
    var orders = Array.isArray(data.orders) ? data.orders : [];
    var activity = Array.isArray(data.activity) ? data.activity : [];

    $("ordersCount").textContent = String(orders.length);
    var badge = $("ordersBadge");
    badge.hidden = orders.length === 0;
    badge.textContent = String(orders.length);

    if (orders.length > 0) {
      $("accessStatus").textContent = "Ожидает оплаты";
      $("accessHint").textContent = "Заявка оформлена. Доступ выдаётся вручную после оплаты.";
    } else {
      $("accessStatus").textContent = "Не активирован";
      $("accessHint").textContent = "Оформите заявку в магазине — доступ выдаётся вручную.";
    }

    renderOrders(orders);
    renderActivity(activity);
  }

  function loadAccountData() {
    return api("/api/account")
      .then(function (data) {
        if (!accountView.hidden) renderAccount(data);
      })
      .catch(function (err) {
        if (err.status === 401) {
          setUser(null);
          hideAccountView();
          openAuth("login", "Войдите, чтобы открыть личный кабинет", "info");
          return;
        }
        toast(err.message || "Не удалось загрузить кабинет", "error");
      });
  }

  function showAccountView(panel) {
    if (!state.user) return;
    homeView.hidden = true;
    accountView.hidden = false;
    document.body.classList.add("is-account");
    setAccountPanel(panel || "overview");
    if (state.user) renderProfile(state.user);
    setFormMsg($("profileMsg"), "");
    setFormMsg($("passwordMsg"), "");
    window.scrollTo(0, 0);
  }

  function hideAccountView() {
    accountView.hidden = true;
    homeView.hidden = false;
    document.body.classList.remove("is-account");
  }

  function openAccount(panel) {
    if (!state.user) {
      openAuth("login", "Войдите, чтобы открыть личный кабинет", "info");
      return;
    }
    if (location.hash !== "#account") {
      history.pushState({ account: true }, "", "#account");
    }
    showAccountView(panel || "overview");
    loadAccountData();
  }

  function closeAccount() {
    hideAccountView();
    if (location.hash === "#account") {
      history.replaceState(null, "", location.pathname + location.search);
    }
  }

  function goHomeSection(id) {
    if (!accountView.hidden) {
      hideAccountView();
      if (location.hash === "#account") {
        history.replaceState(null, "", location.pathname + location.search);
      }
    }
    var target = $(id);
    if (target) {
      window.requestAnimationFrame(function () {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  function syncRoute() {
    if (location.hash === "#account") {
      if (state.user) {
        if (accountView.hidden) {
          showAccountView("overview");
          loadAccountData();
        }
      } else {
        if (!accountView.hidden) hideAccountView();
        openAuth("login", "Войдите, чтобы открыть личный кабинет", "info");
      }
    } else if (!accountView.hidden) {
      hideAccountView();
    }
  }

  window.addEventListener("popstate", syncRoute);
  window.addEventListener("hashchange", syncRoute);

  accountTabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      setAccountPanel(tab.dataset.panel);
    });
  });

  var backHomeBtn = $("backHomeBtn");
  if (backHomeBtn) {
    backHomeBtn.addEventListener("click", function () {
      closeAccount();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  var accountToShop = $("accountToShop");
  if (accountToShop) {
    accountToShop.addEventListener("click", function () {
      goHomeSection("shop");
    });
  }

  var profileForm = $("profileForm");
  if (profileForm) {
    profileForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var nick = $("profileNickInput").value.trim();
      var msg = $("profileMsg");
      setFormMsg(msg, "");
      if (nick.length < 2 || nick.length > 24) {
        setFormMsg(msg, "Ник: от 2 до 24 символов", "error");
        shake(profileForm);
        return;
      }
      var btn = profileForm.querySelector("button[type=submit]");
      setBusy(btn, true);
      api("/api/account", { method: "PATCH", body: { nick: nick } })
        .then(function (res) {
          setBusy(btn, false);
          setUser(res.user);
          renderProfile(res.user);
          setFormMsg(msg, "Ник обновлён", "success");
          toast("Ник обновлён");
          loadAccountData();
        })
        .catch(function (err) {
          setBusy(btn, false);
          setFormMsg(msg, err.message || "Не удалось сохранить", "error");
          shake(profileForm);
        });
    });
  }

  var passwordForm = $("passwordForm");
  if (passwordForm) {
    passwordForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var current = $("passCurrent").value;
      var next = $("passNew").value;
      var repeat = $("passRepeat").value;
      var msg = $("passwordMsg");
      setFormMsg(msg, "");
      if (!current || !next || !repeat) {
        setFormMsg(msg, "Заполните все поля", "error");
        shake(passwordForm);
        return;
      }
      if (next.length < 6) {
        setFormMsg(msg, "Новый пароль: минимум 6 символов", "error");
        shake(passwordForm);
        return;
      }
      if (next !== repeat) {
        setFormMsg(msg, "Пароли не совпадают", "error");
        shake(passwordForm);
        return;
      }
      var btn = passwordForm.querySelector("button[type=submit]");
      setBusy(btn, true);
      api("/api/account/password", {
        method: "POST",
        body: { currentPassword: current, newPassword: next },
      })
        .then(function () {
          setBusy(btn, false);
          passwordForm.reset();
          setFormMsg(msg, "Пароль обновлён", "success");
          toast("Пароль обновлён");
          loadAccountData();
        })
        .catch(function (err) {
          setBusy(btn, false);
          setFormMsg(msg, err.message || "Не удалось обновить пароль", "error");
          shake(passwordForm);
        });
    });
  }

  var logoutBtn = $("logoutBtn");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", function () {
      logoutBtn.disabled = true;
      api("/api/auth/logout", { method: "POST" })
        .then(function () {
          setUser(null);
          closeAccount();
          toast("Вы вышли из аккаунта");
        })
        .catch(function () {
          toast("Не удалось выйти. Попробуйте ещё раз.", "error");
        })
        .then(function () {
          logoutBtn.disabled = false;
        });
    });
  }

  /* ---------- admin invites ---------- */

  function copyText(value) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(value).catch(function () {
        return legacyCopy(value);
      });
    }
    return Promise.resolve(legacyCopy(value));
  }

  function legacyCopy(value) {
    var ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    if (!ok) throw new Error("Не удалось скопировать");
  }

  function renderInvites(list) {
    var wrap = $("inviteList");
    if (!wrap) return;
    wrap.innerHTML = "";
    if (!list.length) {
      wrap.appendChild(makeEl("div", "empty-state", "Инвайт-кодов пока нет. Создайте первый."));
      return;
    }
    list.forEach(function (invite) {
      var used = Boolean(invite.used_at);
      var row = makeEl("div", "invite-row" + (used ? " is-used" : ""));
      var main = makeEl("div", "invite-main");
      main.appendChild(makeEl("code", "invite-code", invite.code));
      if (used) {
        main.appendChild(
          makeEl(
            "span",
            "invite-meta",
            "Использован: " + (invite.used_by_nick || "—") + " · " + formatDate(invite.used_at, true)
          )
        );
      } else {
        main.appendChild(makeEl("span", "invite-meta", "Создан " + formatDate(invite.created_at, true)));
      }
      var side = makeEl("div", "invite-side");
      side.appendChild(
        makeEl("span", "badge " + (used ? "badge-muted" : "badge-ok"), used ? "Использован" : "Активен")
      );
      var actions = makeEl("div", "invite-actions");
      var copyBtn = makeEl("button", "btn btn-outline btn-xs", "Копировать");
      copyBtn.type = "button";
      copyBtn.dataset.inviteAction = "copy";
      copyBtn.dataset.code = invite.code;
      actions.appendChild(copyBtn);
      if (!used) {
        var delBtn = makeEl("button", "btn btn-ghost btn-xs btn-danger", "Удалить");
        delBtn.type = "button";
        delBtn.dataset.inviteAction = "delete";
        delBtn.dataset.code = invite.code;
        actions.appendChild(delBtn);
      }
      side.appendChild(actions);
      row.appendChild(main);
      row.appendChild(side);
      wrap.appendChild(row);
    });
  }

  function loadInvites() {
    if (!(state.user && state.user.isOwner)) return Promise.resolve();
    var msg = $("adminMsg");
    setFormMsg(msg, "");
    return api("/api/admin/invites")
      .then(function (data) {
        renderInvites(Array.isArray(data.invites) ? data.invites : []);
      })
      .catch(function (err) {
        if (err.status === 401 || err.status === 403) {
          setUser(null);
          closeAccount();
          openAuth("login", "Войдите как owner, чтобы открыть админ-панель", "info");
          return;
        }
        setFormMsg(msg, err.message || "Не удалось загрузить инвайт-коды", "error");
      });
  }

  var createInvitesBtn = $("createInvitesBtn");
  if (createInvitesBtn) {
    createInvitesBtn.addEventListener("click", function () {
      if (!(state.user && state.user.isOwner)) return;
      var msg = $("adminMsg");
      setFormMsg(msg, "");
      var select = $("inviteCount");
      var count = select ? Number(select.value) : 1;
      setBusy(createInvitesBtn, true);
      api("/api/admin/invites", { method: "POST", body: { count: count } })
        .then(function (data) {
          setBusy(createInvitesBtn, false);
          var created = Array.isArray(data.invites) ? data.invites : [];
          toast(created.length > 1 ? "Создано кодов: " + created.length : "Инвайт-код создан");
          return loadInvites();
        })
        .catch(function (err) {
          setBusy(createInvitesBtn, false);
          setFormMsg(msg, err.message || "Не удалось создать коды", "error");
        });
    });
  }

  var inviteList = $("inviteList");
  if (inviteList) {
    inviteList.addEventListener("click", function (event) {
      var btn = event.target.closest("[data-invite-action]");
      if (!btn) return;
      var code = btn.dataset.code || "";
      if (btn.dataset.inviteAction === "copy") {
        copyText(code)
          .then(function () {
            toast("Код скопирован: " + code);
          })
          .catch(function () {
            toast("Не удалось скопировать", "error");
          });
        return;
      }
      if (btn.dataset.inviteAction === "delete") {
        btn.disabled = true;
        api("/api/admin/invites/" + encodeURIComponent(code), { method: "DELETE" })
          .then(function () {
            toast("Код удалён");
            return loadInvites();
          })
          .catch(function (err) {
            btn.disabled = false;
            toast(err.message || "Не удалось удалить код", "error");
          });
      }
    });
  }

  /* ---------- navigation & init ---------- */

  if ($("loginBtn")) {
    $("loginBtn").addEventListener("click", function () {
      openAuth("login");
    });
  }
  if ($("registerBtn")) {
    $("registerBtn").addEventListener("click", function () {
      openAuth("register");
    });
  }
  if ($("accountBtn")) {
    $("accountBtn").addEventListener("click", function () {
      openAccount("overview");
    });
  }
  if ($("heroAccountBtn")) {
    $("heroAccountBtn").addEventListener("click", function () {
      if (state.user) openAccount("overview");
      else openAuth("register");
    });
  }

  document.querySelectorAll('a[href^="#"]').forEach(function (link) {
    link.addEventListener("click", function () {
      if (!accountView.hidden && link.getAttribute("href") !== "#account") {
        hideAccountView();
      }
    });
  });

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    if (authModal && !authModal.hidden) {
      closeAuth();
    } else if (cartLayer && !cartLayer.hidden) {
      closeCart();
    }
  });

  renderCart();

  api("/api/auth/me")
    .then(function (data) {
      if (data && data.user) setUser(data.user);
    })
    .catch(function () {})
    .then(function () {
      if (location.hash === "#account") syncRoute();
    });
})();
