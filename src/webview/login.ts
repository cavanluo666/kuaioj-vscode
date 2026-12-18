import type { CaptchaChallenge, CaptchaPathPoint, CaptchaSolution } from '../shared/types';

interface VsCodeApi {
  postMessage(message: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element: ${id}`);
  return element as T;
}

const form = byId<HTMLFormElement>('login-form');
const usernameInput = byId<HTMLInputElement>('username');
const passwordInput = byId<HTMLInputElement>('password');
const togglePassword = byId<HTMLButtonElement>('toggle-password');
const track = byId<HTMLDivElement>('captcha-track');
const backgroundImage = byId<HTMLImageElement>('captcha-bg');
const knob = byId<HTMLButtonElement>('captcha-knob');
const pieceImage = byId<HTMLImageElement>('captcha-piece');
const tip = byId<HTMLSpanElement>('captcha-tip');
const captchaStatus = byId<HTMLSpanElement>('captcha-status');
const refreshButton = byId<HTMLButtonElement>('refresh-captcha');
const errorBox = byId<HTMLDivElement>('login-error');
const loginButton = byId<HTMLButtonElement>('login-button');
const cancelButton = byId<HTMLButtonElement>('cancel-button');
const openSiteButton = byId<HTMLButtonElement>('open-site');

let challenge: CaptchaChallenge | null = null;
let position = { x: 0, y: 0 };
let dragging = false;
let captchaDone = false;
let durationMs = 0;
let path: CaptchaPathPoint[] = [];
let lastPoint: { x: number; y: number; time: number } | null = null;
let dragStartedAt = 0;
let busy = false;
let loadingCaptcha = false;
let succeeded = false;

function setError(message: string): void {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}

function setStatus(message: string): void {
  captchaStatus.textContent = message;
}

function updateButtons(): void {
  loginButton.disabled = busy || loadingCaptcha || succeeded || !challenge || !captchaDone;
  refreshButton.disabled = busy || loadingCaptcha || succeeded;
  cancelButton.disabled = false;
  loginButton.textContent = busy ? '登录中…' : '登录';
  refreshButton.textContent = loadingCaptcha ? '加载中…' : '刷新验证码';
}

function setBusy(value: boolean): void {
  busy = value;
  updateButtons();
}

function renderSlider(): void {
  if (!challenge) return;
  const { width, height, pieceSize } = challenge;
  const left = Math.max(0, Math.min(width - pieceSize, position.x));
  const top = Math.max(0, Math.min(height - pieceSize, position.y));
  position = { x: left, y: top };
  knob.style.left = `${(left / width) * 100}%`;
  knob.style.top = `${(top / height) * 100}%`;
  knob.style.width = `${(pieceSize / width) * 100}%`;
  knob.style.height = `${(pieceSize / height) * 100}%`;
  tip.hidden = dragging || left > 0.5 || top > 0.5 || succeeded;
}

function resetSlider(message = ''): void {
  if (!challenge) return;
  position = { x: challenge.startX || 0, y: challenge.startY || 0 };
  captchaDone = false;
  durationMs = 0;
  path = [];
  lastPoint = null;
  renderSlider();
  setStatus(message);
  updateButtons();
}

function applyChallenge(next: CaptchaChallenge): void {
  challenge = next;
  loadingCaptcha = false;
  backgroundImage.src = next.background;
  pieceImage.src = next.piece;
  track.style.aspectRatio = `${next.width} / ${next.height}`;
  resetSlider('等待拖动验证');
  updateButtons();
}

function clearError(): void {
  setError('');
}

function positionFromEvent(event: PointerEvent): { x: number; y: number } {
  if (!challenge) return { x: 0, y: 0 };
  const rect = track.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return position;
  const scaleX = challenge.width / rect.width;
  const scaleY = challenge.height / rect.height;
  const half = challenge.pieceSize / 2;
  const x = (event.clientX - rect.left) * scaleX - half;
  const y = (event.clientY - rect.top) * scaleY - half;
  return {
    x: Math.max(0, Math.min(challenge.width - challenge.pieceSize, x)),
    y: Math.max(0, Math.min(challenge.height - challenge.pieceSize, y)),
  };
}

function recordPoint(event: PointerEvent, force: boolean): void {
  const now = performance.now();
  if (!force && lastPoint) {
    const dx = position.x - lastPoint.x;
    const dy = position.y - lastPoint.y;
    if (Math.hypot(dx, dy) < 1.5 && now - lastPoint.time < 16) return;
  }
  if (path.length >= 2000) return;
  const point: CaptchaPathPoint = {
    x: Math.round(position.x),
    y: Math.round(position.y),
    t: Math.max(0, Math.round(now - dragStartedAt)),
    trusted: event.isTrusted !== false,
  };
  path.push(point);
  lastPoint = { x: position.x, y: position.y, time: now };
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging) return;
  position = positionFromEvent(event);
  renderSlider();
  recordPoint(event, false);
}

function finishDrag(event: PointerEvent): void {
  if (!dragging) return;
  position = positionFromEvent(event);
  renderSlider();
  recordPoint(event, true);
  durationMs = Math.max(0, Math.round(performance.now() - dragStartedAt));
  dragging = false;
  captchaDone = true;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', finishDrag);
  window.removeEventListener('pointercancel', finishDrag);
  try {
    if (knob.hasPointerCapture(event.pointerId)) knob.releasePointerCapture(event.pointerId);
  } catch {
    // 某些环境不支持 pointer capture，忽略即可。
  }
  renderSlider();
  setStatus('验证完成，可以登录');
  updateButtons();
}

function startDrag(event: PointerEvent): void {
  if (busy || succeeded || !challenge) return;
  event.preventDefault();
  clearError();
  dragging = true;
  captchaDone = false;
  durationMs = 0;
  path = [];
  lastPoint = null;
  dragStartedAt = performance.now();
  position = positionFromEvent(event);
  renderSlider();
  recordPoint(event, true);
  try {
    knob.setPointerCapture(event.pointerId);
  } catch {
    // 忽略 pointer capture 失败。
  }
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', finishDrag);
  window.addEventListener('pointercancel', finishDrag);
  setStatus('松开鼠标完成验证');
}

knob.addEventListener('pointerdown', startDrag);

refreshButton.addEventListener('click', () => {
  if (busy || loadingCaptcha || succeeded) return;
  clearError();
  loadingCaptcha = true;
  captchaDone = false;
  setStatus('验证码加载中…');
  updateButtons();
  vscode.postMessage({ type: 'refreshCaptcha' });
});

togglePassword.addEventListener('click', () => {
  const show = passwordInput.type === 'password';
  passwordInput.type = show ? 'text' : 'password';
  togglePassword.textContent = show ? '隐藏' : '显示';
  togglePassword.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
});

[usernameInput, passwordInput].forEach((input) => {
  input.addEventListener('input', () => {
    if (!succeeded) clearError();
  });
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy || succeeded || loadingCaptcha) return;
  if (!challenge) {
    setError('滑动验证码尚未加载，请点击“刷新验证码”');
    return;
  }
  if (!captchaDone) {
    setError('请先按住拼图块，把它拖到图中缺口处');
    return;
  }
  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  if (!username) {
    setError('请输入用户名');
    usernameInput.focus();
    return;
  }
  if (!password) {
    setError('请输入密码');
    passwordInput.focus();
    return;
  }

  const captcha: CaptchaSolution = {
    id: challenge.id,
    x: Math.round(position.x),
    y: Math.round(position.y),
    path: path.slice(),
    durationMs,
  };

  clearError();
  setBusy(true);
  setStatus('正在登录…');
  vscode.postMessage({ type: 'login', username, password, captcha });
});

cancelButton.addEventListener('click', () => {
  vscode.postMessage({ type: 'cancel' });
});

openSiteButton.addEventListener('click', () => {
  vscode.postMessage({ type: 'openSite' });
});

window.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as { type?: string; [key: string]: unknown };
  if (!message || typeof message !== 'object') return;

  switch (message.type) {
    case 'captcha': {
      const incoming = message.captcha as CaptchaChallenge;
      if (!incoming || typeof incoming.id !== 'string') return;
      applyChallenge(incoming);
      break;
    }
    case 'captchaError': {
      challenge = null;
      loadingCaptcha = false;
      captchaDone = false;
      setStatus('验证码加载失败');
      setError(typeof message.message === 'string' ? message.message : '验证码加载失败');
      updateButtons();
      break;
    }
    case 'busy': {
      setBusy(message.busy === true);
      if (!busy && !succeeded) loadingCaptcha = false;
      updateButtons();
      break;
    }
    case 'loginError': {
      captchaDone = false;
      setBusy(false);
      setStatus('请重新完成滑动验证');
      setError(typeof message.message === 'string' ? message.message : '登录失败，请重试');
      updateButtons();
      break;
    }
    case 'success': {
      succeeded = true;
      busy = false;
      passwordInput.value = '';
      setError('');
      setStatus('登录成功');
      setBusy(false);
      [usernameInput, passwordInput, togglePassword, knob, refreshButton, openSiteButton].forEach((element) => {
        (element as HTMLButtonElement | HTMLInputElement).disabled = true;
      });
      break;
    }
  }
});

updateButtons();
vscode.postMessage({ type: 'ready' });