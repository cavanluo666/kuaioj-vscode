(function () {
  var root = document.documentElement;
  var toggle = document.getElementById('theme-toggle');
  var saved = null;
  try {
    saved = localStorage.getItem('kuaioj-site-theme');
  } catch (e) {
    saved = null;
  }

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    if (toggle) {
      toggle.textContent = theme === 'dark' ? '☀️' : '🌙';
      toggle.setAttribute('aria-label', theme === 'dark' ? '切换到浅色主题' : '切换到深色主题');
    }
  }

  var initial = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(initial);

  if (toggle) {
    toggle.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try {
        localStorage.setItem('kuaioj-site-theme', next);
      } catch (e) {
        /* 忽略本地存储失败 */
      }
    });
  }

  var copyBtn = document.getElementById('copy-install');
  var toast = document.getElementById('toast');
  var toastTimer = null;

  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.classList.remove('show');
    }, 1900);
  }

  function fallbackCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(area);
    return ok;
  }

  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var command = 'code --install-extension kuaioj-vscode-0.3.0.vsix';
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(command).then(function () {
          copyBtn.textContent = '已复制';
          showToast('安装命令已复制');
          setTimeout(function () { copyBtn.textContent = '复制'; }, 1600);
        }).catch(function () {
          showToast(fallbackCopy(command) ? '安装命令已复制' : '复制失败，请手动复制');
        });
      } else {
        showToast(fallbackCopy(command) ? '安装命令已复制' : '复制失败，请手动复制');
      }
    });
  }
})();
