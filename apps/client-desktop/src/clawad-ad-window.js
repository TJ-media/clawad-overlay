"use strict";
// 오버레이 광고 표시 창 (CLAW-90).
//
// 펫 창 바로 아래에 광고 한 줄을 띄운다. 표시 판단·번들 선택·스풀 기록은 clawad-ad-runtime.js가
// 하고, 여기서는 창 생성·배치·표시만 맡는다.
//
// 창 규칙: 투명·프레임 없음·최상단·작업표시줄 제외·포커스 불가, 그리고 **클릭 통과**.
// 클릭 광고는 별도 동의가 필요한 기능이라 이 창은 입력을 전혀 받지 않는다.

const path = require("node:path");
const fs = require("node:fs");
const { BrowserWindow, ipcMain, powerMonitor, shell } = require("electron");
const { createAdRuntime } = require("./clawad-ad-runtime");
const { createSiblingCommandRunner } = require("./clawad-cli-bridge");
const { classifyCloakState } = require("./win-cloak-recovery");
const { WIN_TOPMOST_LEVEL } = require("./topmost-runtime");
const clawadAuthState = require("./clawad-auth-state");
const { ADS_EXHAUSTED_NOTICE, LOGIN_NOTICE, rotatingNotice } = require("./clawad-ad-notices");
const clawadSurfaceLock = require("./clawad-surface-lock");
const { keepOutOfTaskbar } = require("./taskbar");
// 폭 결정은 순수 함수로 분리해 Electron 없이 검증한다 (CLAW-156).
const { NOTICE_MAX_WIDTH, NOTICE_STRIP_HEIGHT, clampWidth, shouldAdopt, stripHeight } = require("./clawad-ad-width");

const isMac = process.platform === "darwin";
const isWin = process.platform === "win32";
const isLinux = process.platform === "linux";

/** 표시 재평가 주기. 노출 빈도 정책이 아니라 "지금 무엇을 보여줄지" 다시 계산하는 간격이다. */
const TICK_MS = 1000;
/** 페인트 ACK가 이 안에 없으면 빈/정지 렌더러로 보고 창을 다시 만든다. */
const PAINT_ACK_TIMEOUT_MS = 2500;
const FILE_CHANGE_DEBOUNCE_MS = 25;
const PREPARING_NOTICE = "광고 준비 중…";
/**
 * 2행 패널 높이(논리 픽셀). 세션 HUD처럼 body 여백을 두므로 그만큼 더 잡는다. 폭은 정책값 maxWidthPx.
 * 1행 17 + 행간 2 + 2행 14 + 패널 상하 패딩 10 + body 상하 여백 10 = 53에 여유 2 (CLAW-138).
 * 실측값이다 — 행 높이는 폰트 스택의 line-height에 달려 있어 줄이면 2행이 잘린다.
 * body 여백은 세션 HUD와 같은 값(2px/8px)이라 두 패널이 같은 자리에 같은 크기로 앉는다.
 */
/**
 * 기본(한 줄) 패널 높이. 실제 높이 판단은 stripHeight가 한다 (CLAW-162).
 *
 * 짧은 광고도 두 줄 높이로 뜨지만 `#strip`이 세로 가운데 정렬이라 여백으로 보인다 —
 * 내용에 맞춰 높이까지 줄이려면 렌더러가 높이를 재서 보고해야 하는데, 폭과 달리
 * 스트립이 `height: 100%`라 창 크기에 되먹임이 생긴다. 별도 설계가 필요해 후속으로 둔다.
 */
const STRIP_HEIGHT = NOTICE_STRIP_HEIGHT;
/** 펫과 광고 줄 사이 여백. */
const PET_GAP = 6;
/** 안내 문구 창 폭 상한. 폭 결정은 clawad-ad-width.js가 모아 갖는다. */
const NOTICE_WIDTH = NOTICE_MAX_WIDTH;
/** 로그인으로 해결되는 상태. 그 외(네트워크 장애 등)는 안내해도 사용자가 할 일이 없다. */
const LOGIN_PROMPT_STATUSES = new Set(["logged-out", "login-needed", "consent-needed"]);

function scaled(value, scale) {
  return Math.max(1, Math.round(value * (Number.isFinite(scale) && scale > 0 ? scale : 1)));
}

module.exports = function initClawadAdWindow(ctx) {
  const runtime = createAdRuntime({ dataDir: ctx.dataDir, requireRenderAck: true, strictActivity: true, scopeEnabled: ctx.scopeEnabled });
  const syncRunner = createSiblingCommandRunner("scheduled-sync.js", { dataDir: runtime.dataDir });
  const setTimeoutFn = typeof ctx.setTimeout === "function" ? ctx.setTimeout : setTimeout;
  const clearTimeoutFn = typeof ctx.clearTimeout === "function" ? ctx.clearTimeout : clearTimeout;
  const watchFn = typeof ctx.watch === "function" ? ctx.watch : fs.watch;
  let adWindow = null;
  let ready = false;
  let timer = null;
  let lastPayload = null;
  let lastBounds = null;
  let systemSuspended = false;
  let lastClickable = null;
  let ipcBound = false;
  let paintAckTimer = null;
  let waitingRenderId = null;
  let recovering = false;
  let watchDebounceTimer = null;
  let dataWatcher = null;
  let workStateWatcher = null;
  /** 렌더러가 마지막으로 알려준 내용 자연 폭(CSS px). 없으면 정책 상한을 그대로 쓴다. */
  let contentWidthPx = null;

  function getScale() {
    return typeof ctx.getTextScale === "function" ? ctx.getTextScale() : 1;
  }

  function computeBounds(payload) {
    const petBounds = typeof ctx.getPetWindowBounds === "function" ? ctx.getPetWindowBounds() : null;
    if (!petBounds) return null;
    const scale = getScale();
    const width = scaled(clampWidth(contentWidthPx, payload.maxWidthPx), scale);
    // 광고만 두 줄을 쓴다. 안내·로그인은 한 줄이라 기존 높이 그대로다 (CLAW-162).
    const height = scaled(stripHeight(payload.kind), scale);
    const centerX = petBounds.x + Math.round(petBounds.width / 2);
    const centerY = petBounds.y + Math.round(petBounds.height / 2);
    const workArea = typeof ctx.getNearestWorkArea === "function"
      ? ctx.getNearestWorkArea(centerX, centerY)
      : null;
    let x = centerX - Math.round(width / 2);
    let y = petBounds.y + petBounds.height + scaled(PET_GAP, scale);
    if (workArea) {
      // 화면 밖으로 나가면 안쪽으로 당기고, 아래에 자리가 없으면 펫 위로 올린다.
      x = Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - width);
      if (y + height > workArea.y + workArea.height) {
        y = petBounds.y - height - scaled(PET_GAP, scale);
      }
      y = Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - height);
    }
    return { x, y, width, height };
  }

  function ensureWindow() {
    if (adWindow && !adWindow.isDestroyed()) return adWindow;
    ready = false;
    adWindow = new BrowserWindow({
      ...(!isWin && ctx.win && !ctx.win.isDestroyed() ? { parent: ctx.win } : {}),
      width: 320,
      height: scaled(STRIP_HEIGHT, getScale()),
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: !isMac && !isWin,
      focusable: false,
      hasShadow: false,
      backgroundColor: "#00000000",
      ...(isMac ? { type: "panel" } : {}),
      ...(isLinux ? { type: "toolbar" } : {}),
      webPreferences: {
        preload: path.join(__dirname, "preload-clawad-ad.js"),
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    // 기본은 클릭 통과다. 링크가 있는 광고를 표시할 때만 입력을 받는다(applyClickable).
    adWindow.setIgnoreMouseEvents(true, { forward: false });
    if (isWin) {
      if (typeof ctx.reassertAdBelowPet === "function") ctx.reassertAdBelowPet();
      else adWindow.setAlwaysOnTop(true, WIN_TOPMOST_LEVEL);
    }
    if (typeof ctx.guardAlwaysOnTop === "function") ctx.guardAlwaysOnTop(adWindow);

    const createdWindow = adWindow;
    const recoverCreatedWindow = (reason) => {
      if (adWindow !== createdWindow || createdWindow.isDestroyed()) return false;
      return recoverWindow(reason);
    };
    adWindow.webContents.once("did-finish-load", () => {
      if (adWindow !== createdWindow || createdWindow.isDestroyed()) return;
      ready = true;
      if (lastPayload) send(lastPayload);
    });
    adWindow.webContents.on("render-process-gone", () => recoverCreatedWindow("renderer gone"));
    adWindow.webContents.on("did-fail-load", (_event, errorCode, _ignoredDescription, _ignoredUrl, isMainFrame) => {
      if (isMainFrame === false || errorCode === -3) return;
      recoverCreatedWindow(`load failed (${errorCode})`);
    });
    adWindow.on("unresponsive", () => recoverCreatedWindow("renderer unresponsive"));
    adWindow.on("closed", () => {
      if (adWindow === createdWindow) {
        adWindow = null;
        ready = false;
      }
    });
    adWindow.loadFile(path.join(__dirname, "clawad-ad.html"));
    return adWindow;
  }

  function clearPaintAckTimer() {
    if (paintAckTimer) clearTimeoutFn(paintAckTimer);
    paintAckTimer = null;
    waitingRenderId = null;
  }

  function recoverWindow(reason) {
    if (recovering) return false;
    const failedWindow = adWindow;
    if (!failedWindow || failedWindow.isDestroyed()) return false;
    recovering = true;
    clearPaintAckTimer();
    // ACK된 구간도 장애가 난 시각에 닫아 빈 창 시간을 표시 사실에 포함하지 않는다.
    try {
      if (typeof runtime.stop === "function") runtime.stop(Date.now());
      else if (typeof runtime.cancelPending === "function") runtime.cancelPending();
    } catch { /* 창 복구를 막지 않는다 */ }
    lastPayload = null;
    ready = false;
    try { failedWindow.destroy(); } catch { /* 다음 tick의 재생성을 막지 않는다 */ }
    if (adWindow === failedWindow) adWindow = null;
    recovering = false;
    console.warn(`ClawAd: reset ad window after ${reason}`);
    if (timer) requestTick();
    return true;
  }

  function armPaintAck(renderId) {
    if (typeof renderId !== "string" || renderId.length === 0 || waitingRenderId === renderId) return;
    clearPaintAckTimer();
    waitingRenderId = renderId;
    paintAckTimer = setTimeoutFn(() => {
      if (waitingRenderId !== renderId) return;
      recoverWindow("paint ACK timeout");
    }, PAINT_ACK_TIMEOUT_MS);
    if (paintAckTimer && typeof paintAckTimer.unref === "function") paintAckTimer.unref();
  }

  function send(payload) {
    if (!adWindow || adWindow.isDestroyed() || !ready) return;
    // 렌더러에는 URL을 주지 않는다. 링크 여부만 알려주고 실제 열기는 메인이 한다.
    // kind는 [광고] 표기를 붙일지 정한다 — 광고가 아닌 안내에 [광고]를 붙이지 않는다.
    adWindow.webContents.send("clawad-ad:update", payload
      ? {
        kind: payload.kind,
        text: payload.text,
        brand: payload.brand,
        reward: payload.reward,
        maxWidthPx: clampWidth(null, payload.maxWidthPx),
        textScale: getScale(),
        dismissible: payload.kind === "notice" && payload.dismissible === true,
        dismissLabel: payload.kind === "notice" && typeof payload.dismissLabel === "string" ? payload.dismissLabel : "",
        linked: payload.kind === "login" || Boolean(payload.clickUrl),
        renderId: payload.kind === "ad" ? payload.renderId : undefined,
      }
      : null);
    if (payload && payload.kind === "ad") armPaintAck(payload.renderId);
  }

  /**
   * 지금 무엇을 보여줄지 고른다 (CLAW-138 후속). 우선순위는 로그인 안내 → 광고 → 안내 문구다.
   *
   * 미로그인이 가장 앞인 이유: 그 상태에서는 번들도 정책도 내려오지 않으므로 광고가 뜰 수 없고,
   * 사용자가 손쓸 수 있는 유일한 상태다. 안내 문구는 광고 재고가 없을 때의 자리 채움이라 맨 뒤다.
   */
  function choosePayload(now) {
    const auth = readLoginPrompt();
    if (auth) {
      // 광고에서 안내로 넘어가는 순간 열려 있던 표시 구간을 닫는다.
      // 안 닫으면 안내를 띄우는 내내 광고를 보여준 것으로 신고된다.
      try { runtime.stop(now); } catch { /* 표시 전환을 막지 않는다 */ }
      return { kind: "login", text: LOGIN_NOTICE, brand: "", reward: null, clickUrl: null, maxWidthPx: NOTICE_WIDTH };
    }
    const ad = runtime.tick(now);
    if (ad) return { ...ad, kind: "ad" };
    if (typeof runtime.isWorking === "function" && runtime.isWorking(now)
      && typeof runtime.canRender === "function" && !runtime.canRender(now)) {
      syncRunner.run([runtime.dataDir]);
      if (ctx.clawadNoticesHidden) return null;
      const context = runtime.displayContext(now);
      if (!context) return null;
      return {
        kind: "notice",
        text: PREPARING_NOTICE,
        brand: "",
        reward: context.reward,
        dismissible: false,
        dismissLabel: "",
        clickUrl: null,
        maxWidthPx: context.maxWidthPx,
      };
    }
    if (ctx.clawadNoticesHidden) return null;
    const context = runtime.displayContext(now);
    if (!context) return null;
    return {
      kind: "notice",
      text: rotatingNotice(now),
      // 2행 왼쪽은 광고일 때 광고주가 앉는 자리다. 안내에서는 비어 있고,
      // 오늘 광고를 다 본 상태일 때만 그 사실을 적는다. 오른쪽은 그대로 적립 현황이다.
      brand: context.exhausted ? ADS_EXHAUSTED_NOTICE : "",
      reward: context.reward,
      dismissible: true,
      dismissLabel: typeof ctx.noticeDismissLabel === "function" ? ctx.noticeDismissLabel() : "",
      clickUrl: null,
      maxWidthPx: context.maxWidthPx,
    };
  }

  /** 세션 목록(세션 HUD)이 떠 있는가. 알 수 없으면 false — 모르는 이유로 광고를 멈추지 않는다. */
  function isSessionHudVisible() {
    try {
      return typeof ctx.sessionHudVisible === "function" ? ctx.sessionHudVisible() === true : false;
    } catch {
      return false;
    }
  }

  /** 로그인 안내를 띄울 상태인가. 로그인을 실행할 수 없으면(CLI 미설치) 누를 곳이 없으므로 띄우지 않는다. */
  function readLoginPrompt() {
    try {
      const state = clawadAuthState.readAuthState({ dataDir: runtime.dataDir });
      return state && state.canLogin && LOGIN_PROMPT_STATUSES.has(state.status) ? state : null;
    } catch {
      // 상태를 못 읽는다고 광고 표시를 막지 않는다.
      return null;
    }
  }

  /** 누를 곳이 있는 표시(링크 광고·로그인 안내)만 클릭을 받는다. 없으면 창이 입력을 통째로 통과시킨다. */
  function applyClickable(win, clickable) {
    if (clickable === lastClickable) return;
    win.setIgnoreMouseEvents(!clickable, { forward: false });
    lastClickable = clickable;
  }

  /**
   * 표시 중인 광고의 링크를 기본 브라우저로 연다.
   * 열기만 하고 **클릭을 기록·전송하지 않는다** — 클릭 정보 수집은 별도 동의가 있을 때만 가능하다(규칙 §6).
   * URL은 런타임이 https만 통과시킨 값이고, 렌더러가 보낸 값을 쓰지 않는다.
   */
  function openCurrentAd() {
    // 로그인 안내를 누르면 로그인 흐름을 띄운다. login.js가 브라우저를 열고 loopback으로 받는다 —
    // 오버레이는 인증을 재구현하지 않는다 (clawad-auth-state.js 주석, 계약 §3.4).
    if (lastPayload && lastPayload.kind === "login") {
      try {
        const result = clawadAuthState.startLogin({ dataDir: runtime.dataDir });
        return result && result.status === "started";
      } catch (err) {
        console.warn("ClawAd: failed to start login:", err && err.message);
        return false;
      }
    }
    const url = lastPayload && lastPayload.clickUrl;
    if (!url) return false;
    try {
      shell.openExternal(url);
      // URL은 남기지 않는다 — 클릭 대상 기록은 클릭 정보 수집에 해당한다.
      console.log("ClawAd: opened the current ad link in the default browser");
      return true;
    } catch (err) {
      console.warn("ClawAd: failed to open ad link:", err && err.message);
      return false;
    }
  }

  function applyBounds(win, payload) {
    const bounds = computeBounds(payload);
    if (!bounds) return;
    // 매 tick마다 같은 값을 다시 넣으면 창이 깜빡인다. 바뀔 때만 적용한다.
    if (lastBounds && lastBounds.x === bounds.x && lastBounds.y === bounds.y
      && lastBounds.width === bounds.width && lastBounds.height === bounds.height) return;
    win.setBounds(bounds);
    lastBounds = bounds;
  }

  function showAd(payload) {
    lastPayload = payload;
    const win = ensureWindow();
    if (!win || win.isDestroyed()) return;
    applyBounds(win, payload);
    applyClickable(win, payload.kind === "login" || Boolean(payload.clickUrl) || payload.dismissible === true);
    send(payload);
    if (!win.isVisible()) {
      win.showInactive();
      keepOutOfTaskbar(win);
      if (typeof ctx.reapplyMacVisibility === "function") ctx.reapplyMacVisibility();
    }
    if (isWin && typeof ctx.reassertAdBelowPet === "function") ctx.reassertAdBelowPet();
  }

  function hideAd() {
    lastPayload = null;
    clearPaintAckTimer();
    if (!adWindow || adWindow.isDestroyed()) return;
    send(null);
    applyClickable(adWindow, false);
    if (adWindow.isVisible()) adWindow.hide();
  }

  /** 표시 구간을 닫고 광고를 숨긴다. 락은 계속 쥔 채로 둔다(같은 서피스가 곧 다시 표시한다). */
  function suspend() {
    runtime.stop();
    hideAd();
  }

  /**
   * 한 번 평가해서 표시/숨김을 반영한다.
   *
   * 광고를 그릴 수 있을 때만 서피스 락을 쥐고, **락을 쥔 동안에만** 표시한다 (CLAW-119).
   * 락이 없으면(다른 서피스가 쥐고 있으면) 표시하지 않는다 — 이중 표시·이중 계상 방지.
   * 펫이 숨겨져 있으면 광고도 숨긴다: 안 보이는 시간을 노출 구간으로 남기지 않는다.
   */
  function onSystemSuspend() {
    systemSuspended = true;
    suspend();
  }

  function onSystemResume() {
    systemSuspended = false;
    requestTick();
  }

  function tick() {
    if (systemSuspended) return;
    const petHidden = typeof ctx.petHidden === "boolean" ? ctx.petHidden : false;
    if (petHidden) {
      suspend();
      releaseSurface();
      return;
    }
    // 펫을 클릭해 세션 목록이 열려 있으면 비켜준다. 둘 다 펫 아래에 붙어서 겹치는데,
    // 사용자가 방금 눌러서 띄운 쪽이 우선이다. 락은 쥔 채로 둔다 — 목록을 닫으면 바로 돌아온다.
    if (isSessionHudVisible()) {
      suspend();
      return;
    }
    // 광고·안내·로그인 중 무엇을 띄울지는 choosePayload가 정한다. 광고 재고가 없어도
    // 안내 문구가 남으므로 canRender()로 미리 잘라내지 않는다.
    const payload = choosePayload(Date.now());
    if (!payload) {
      suspend();
      releaseSurface();
      return;
    }
    // 안내를 띄울 때도 락을 쥔다 — 오버레이가 둘 뜨면 안내도 둘로 보인다.
    if (!clawadSurfaceLock.ownsAdSurface() && !clawadSurfaceLock.acquireAdSurface()) {
      suspend();
      return;
    }
    showAd(payload);
  }

  function releaseSurface() {
    if (!clawadSurfaceLock.ownsAdSurface()) return;
    try {
      clawadSurfaceLock.releaseAdSurface();
    } catch { /* 반환 실패는 statusline이 stale로 회수한다 */ }
  }

  function requestTick() {
    if (watchDebounceTimer) return;
    watchDebounceTimer = setTimeoutFn(() => {
      watchDebounceTimer = null;
      try { tick(); } catch (err) { console.warn("ClawAd: watched state tick failed:", err && err.message); }
    }, FILE_CHANGE_DEBOUNCE_MS);
    if (watchDebounceTimer && typeof watchDebounceTimer.unref === "function") watchDebounceTimer.unref();
  }

  function watchWorkState() {
    if (workStateWatcher) return;
    try {
      workStateWatcher = watchFn(path.join(runtime.dataDir, "work-state"), () => requestTick());
      if (workStateWatcher && typeof workStateWatcher.unref === "function") workStateWatcher.unref();
      if (workStateWatcher && typeof workStateWatcher.on === "function") {
        workStateWatcher.on("error", () => {
          try { workStateWatcher.close(); } catch {}
          workStateWatcher = null;
        });
      }
    } catch { /* 1초 poll과 상위 디렉터리 감시가 fallback이다 */ }
  }

  function startWatchers() {
    watchWorkState();
    if (dataWatcher) return;
    try {
      dataWatcher = watchFn(runtime.dataDir, (_event, filename) => {
        const name = typeof filename === "string" ? filename : String(filename || "");
        if (name === "work-state") watchWorkState();
        if (!name || name === "work-state" || name === "bundles.json" || name === "overlay-policy.json"
          || name === "reward-summary.json" || name === "ad-inventory.json" || name === "paused"
          || name === "auth.json" || name === "sync-state.json") requestTick();
      });
      if (dataWatcher && typeof dataWatcher.unref === "function") dataWatcher.unref();
    } catch { /* 1초 poll이 fallback이다 */ }
  }

  function stopWatchers() {
    if (watchDebounceTimer) clearTimeoutFn(watchDebounceTimer);
    watchDebounceTimer = null;
    for (const watcher of [workStateWatcher, dataWatcher]) {
      try { if (watcher && typeof watcher.close === "function") watcher.close(); } catch {}
    }
    workStateWatcher = null;
    dataWatcher = null;
  }

  function start() {
    if (timer) return;
    startWatchers();
    powerMonitor?.on("suspend", onSystemSuspend);
    powerMonitor?.on("resume", onSystemResume);
    if (!ipcBound) {
      // 렌더러는 "열어달라"만 보낸다. 어떤 URL을 열지는 메인이 결정한다.
      ipcMain.on("clawad-ad:open", (event) => {
        if (!adWindow || adWindow.isDestroyed()) return;
        if (event.sender !== adWindow.webContents) return;
        openCurrentAd();
      });
      ipcMain.on("clawad-ad:dismiss-notice", (event) => {
        if (!adWindow || adWindow.isDestroyed()) return;
        if (event.sender !== adWindow.webContents) return;
        if (!lastPayload || lastPayload.kind !== "notice" || lastPayload.dismissible !== true) return;
        if (typeof ctx.toggleClawadNotices !== "function") return;
        ctx.toggleClawadNotices();
      });
      // 렌더러가 잰 내용 폭. 창이 곧 패널이라 짧은 광고에 창을 좁혀 준다 (CLAW-156).
      ipcMain.on("clawad-ad:width", (event, px) => {
        if (!adWindow || adWindow.isDestroyed()) return;
        if (event.sender !== adWindow.webContents) return;
        if (!Number.isFinite(px) || px <= 0) return;
        const next = Math.ceil(px);
        if (!shouldAdopt(next, contentWidthPx)) return;
        contentWidthPx = next;
        if (lastPayload) applyBounds(adWindow, lastPayload);
      });
      ipcMain.on("clawad-ad:painted", (event, renderId) => {
        if (!adWindow || adWindow.isDestroyed() || event.sender !== adWindow.webContents) return;
        if (!lastPayload || lastPayload.kind !== "ad" || lastPayload.renderId !== renderId) return;
        if (typeof runtime.confirmRendered !== "function" || !runtime.confirmRendered(renderId, Date.now())) return;
        clearPaintAckTimer();
      });
      ipcBound = true;
    }
    tick();
    timer = setInterval(() => {
      try { tick(); } catch (err) { console.warn("ClawAd: ad tick failed:", err && err.message); }
    }, TICK_MS);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  function reposition() {
    if (!adWindow || adWindow.isDestroyed() || !adWindow.isVisible() || !lastPayload) return;
    applyBounds(adWindow, lastPayload);
  }

  /** 종료·일시중지. 표시 중이던 구간을 스풀에 남기고 락을 반환한 뒤 창을 정리한다. */
  function cleanup() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    stopWatchers();
    powerMonitor?.removeListener("suspend", onSystemSuspend);
    powerMonitor?.removeListener("resume", onSystemResume);
    systemSuspended = false;
    clearPaintAckTimer();
    try { runtime.stop(); } catch { /* 종료 경로를 막지 않는다 */ }
    releaseSurface();
    if (ipcBound) {
      ipcMain.removeAllListeners("clawad-ad:open");
      ipcMain.removeAllListeners("clawad-ad:dismiss-notice");
      ipcMain.removeAllListeners("clawad-ad:width");
      ipcMain.removeAllListeners("clawad-ad:painted");
      ipcBound = false;
    }
    lastPayload = null;
    lastBounds = null;
    lastClickable = null;
    if (adWindow && !adWindow.isDestroyed()) adWindow.destroy();
    adWindow = null;
    ready = false;
  }

  /** Windows DWM cloak가 현재 데스크톱의 보이는 광고창을 가렸을 때 직접 해제한다. */
  function recoverIfCloaked() {
    const inspector = ctx.cloakInspector;
    const target = adWindow;
    if (!isWin || !inspector || !inspector.available || !target || target.isDestroyed() || !target.isVisible()) {
      return "unavailable";
    }
    try {
      const flag = inspector.readCloakState(target);
      if (!flag) return "clean";
      const verdict = classifyCloakState(flag, inspector.isOnCurrentVirtualDesktop(target));
      if (verdict !== "recover") return verdict;
      if (!inspector.uncloak(target)) {
        recoverWindow("DWM cloak recovery failure");
        return "failed";
      }
      target.showInactive();
      if (typeof ctx.reassertAdBelowPet === "function") ctx.reassertAdBelowPet();
      else target.setAlwaysOnTop(true, WIN_TOPMOST_LEVEL);
      keepOutOfTaskbar(target);
      if (inspector.readCloakState(target) === 0) return "recovered";
      recoverWindow("persistent DWM cloak");
      return "failed";
    } catch {
      return "failed";
    }
  }

  return {
    canRender: (now) => runtime.canRender(now),
    // 로그인 안내는 끌 수 없다. 안내 문구와 달리 사용자가 손쓸 수 있는 유일한 상태를 알리는
    // 화면이고, choosePayload가 그것을 안내 문구보다 먼저 고른다 — 이 상태에서 "안내 끄기"를
    // 메뉴에 남기면 눌러도 아무 것도 사라지지 않는 죽은 항목이 된다.
    canShowNotices: (now) => !readLoginPrompt() && Boolean(runtime.displayContext(now)),
    cleanup,
    getWindow: () => adWindow,
    openCurrentAd,
    reposition,
    recoverIfCloaked,
    rewardShopUrl: () => runtime.rewardShopUrl(),
    start,
    tick,
  };
};

module.exports.__test = { FILE_CHANGE_DEBOUNCE_MS, PAINT_ACK_TIMEOUT_MS, PREPARING_NOTICE, STRIP_HEIGHT, TICK_MS, scaled };
