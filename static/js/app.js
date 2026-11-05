(function () {
  var BASE = '/api/v1/jsplugin/musicfree-adapter';

  // ===== 主题跟随：读取 songloft 的主题设置并同步到本插件页面 =====
  // 插件设置页与 songloft 主站同源，可直接读取 localStorage 中的主题配置。
  // 同时兼容宿主通过 postMessage 下发主题，以及系统 prefers-color-scheme 兜底。
  function detectSongloftTheme() {
    // 1. 常见的 songloft / 通用主题存储键
    var keys = ['theme', 'songloft-theme', 'theme-mode', 'app-theme', 'color-theme', 'settings'];
    for (var i = 0; i < keys.length; i++) {
      var raw = null;
      try { raw = localStorage.getItem(keys[i]); } catch (e) {}
      if (!raw) continue;
      var val = String(raw).toLowerCase();
      // settings 可能是 JSON 对象
      if (val.charAt(0) === '{') {
        try {
          var obj = JSON.parse(raw);
          var mode = (obj.theme || obj.themeMode || obj.mode || obj.appearance || '').toString().toLowerCase();
          if (mode === 'dark' || mode === 'light') return mode;
        } catch (e) {}
      }
      if (val.indexOf('dark') !== -1) return 'dark';
      if (val.indexOf('light') !== -1) return 'light';
    }
    // 2. 兜底：跟随系统
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    return 'light';
  }

  function applyTheme(theme) {
    var isDark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', isDark);
  }

  function syncTheme() {
    applyTheme(detectSongloftTheme());
  }

  // 初始化时立即应用，避免闪白
  syncTheme();

  // 监听其他标签页中 localStorage 的变化（用户在设置中切换主题）
  window.addEventListener('storage', function (e) {
    if (e.key && /theme|appearance|settings/i.test(e.key)) syncTheme();
  });

  // 监听宿主通过 postMessage 下发的主题（若插件运行在 iframe 中）
  window.addEventListener('message', function (e) {
    var data = e.data;
    if (!data || typeof data !== 'object') return;
    var theme = data.theme || data.themeMode || (data.payload && data.payload.theme);
    if (theme === 'dark' || theme === 'light') applyTheme(theme);
  });

  // 监听系统主题变化（仅当未存储显式偏好时生效）
  if (window.matchMedia) {
    var mql = window.matchMedia('(prefers-color-scheme: dark)');
    if (mql.addEventListener) {
      mql.addEventListener('change', syncTheme);
    } else if (mql.addListener) {
      mql.addListener(syncTheme);
    }
  }
  // ===== 主题跟随结束 =====

  function getToken() {
    var auth = JSON.parse(localStorage.getItem('songloft-auth') || '{}');
    return auth.accessToken || '';
  }

  function apiUrl(path, params) {
    var url = BASE + path;
    var token = getToken();
    if (token) {
      url += (url.indexOf('?') === -1 ? '?' : '&') + 'access_token=' + encodeURIComponent(token);
    }
    if (params) {
      url += (url.indexOf('?') === -1 ? '?' : '&') + params;
    }
    return url;
  }

  function ajax(method, path, body, callback) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, apiUrl(path), true);
    xhr.setRequestHeader('Accept', 'application/json');
    if (body) {
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.send(JSON.stringify(body));
    } else {
      xhr.send();
    }
    xhr.onload = function () {
      try {
        callback(null, JSON.parse(xhr.responseText));
      } catch (e) {
        callback(e, null);
      }
    };
    xhr.onerror = function () {
      callback(new Error('Network error'), null);
    };
  }

  function showStatus(el, msg, isError) {
    el.innerHTML = '<div class="message ' + (isError ? 'error-message' : 'success-message') + '">' + msg + '</div>';
  }

  // --- 顶部导航标签切换 ---
  var navTabs = document.querySelectorAll('.nav-tab');
  var tabPages = document.querySelectorAll('.tab-page');
  function switchTab(name) {
    navTabs.forEach(function (t) { t.classList.toggle('active', t.getAttribute('data-tab') === name); });
    tabPages.forEach(function (p) {
      p.classList.toggle('active', p.getAttribute('data-page') === name);
    });
    if (name === 'rank') loadRankLists();
    if (name === 'hotsheet') loadHotSheetLists();
    if (name === 'thirdparty') switchToTpTab();
    if (name === 'home') {
      hideRankDetail();
      hideHotSheetDetail();
      hotSongsEl.style.display = '';
      searchResultsWrap.style.display = 'none';
      searchState.end = true;
      loadHotSongs();
    }
  }
  navTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      switchTab(tab.getAttribute('data-tab'));
    });
  });
  // 跳转到设置页
  window.goToSettings = function () {
    switchTab('settings');
  };

  // --- Load plugin list ---
  var pluginListEl = document.getElementById('plugin-list');
  var noPluginTip = document.getElementById('no-plugin-tip');
  // 更新首页无插件提示的显示状态
  function updateNoPluginTip(plugins) {
    if (!noPluginTip) return;
    var hasEnabled = (plugins || []).some(function (p) { return p.enabled !== false; });
    noPluginTip.style.display = hasEnabled ? 'none' : '';
  }
  function loadPluginList() {
    ajax('GET', '/plugins', null, function (err, data) {
      if (err || !data) {
        pluginListEl.innerHTML = '<div class="message error-message">加载插件列表失败</div>';
        return;
      }
      var plugins = data.plugins || [];
      window._allPlugins = plugins;
      updateNoPluginTip(plugins);
      if (plugins.length === 0) {
        pluginListEl.innerHTML = '<div class="empty-state">暂无已安装的 MusicFree 插件，点击右上角「添加插件」安装。</div>';
        return;
      }
      var html = '<div class="table-wrap"><table class="data-table plugins"><thead><tr><th>平台名称</th><th>版本</th><th>功能</th><th>状态</th><th></th></tr></thead><tbody>';
      plugins.forEach(function (p) {
        var caps = p.capabilities || {};
        var features = [];
        if (caps.search) features.push('搜索');
        if (caps.getMediaSource) features.push('播放');
        if (caps.getLyric) features.push('歌词');
        if (caps.importMusicSheet) features.push('歌单导入');
        var featStr = features.join(', ') || '无';
        var enabled = p.enabled !== false;
        var safeUrl = escapeHtml(p.url);
        var toggle = '<label class="switch" title="' + (enabled ? '已启用' : '已停用') + '">' +
          '<input type="checkbox" ' + (enabled ? 'checked' : '') +
          ' onchange="togglePlugin(\'' + safeUrl + '\', this.checked)" />' +
          '<span class="switch-slider"></span></label>';
        html += '<tr class="' + (enabled ? '' : 'row-disabled') + '">' +
          '<td><div class="cell-title">' + escapeHtml(p.platform) + '</div>' +
            '<div class="cell-sub">v' + escapeHtml(p.version) + ' · ' + featStr + ' · ' + (enabled ? '已启用' : '已停用') + '</div></td>' +
          '<td>' + escapeHtml(p.version) + '</td>' +
          '<td>' + featStr + '</td>' +
          '<td>' + toggle + '</td>' +
          '<td class="col-op">' +
            (p.srcUrl ? '<button class="btn btn-small" onclick="updatePlugin(\'' + safeUrl + '\')" style="margin-right:4px">更新</button>' : '') +
            '<button class="btn btn-small btn-primary" onclick="openVarsModal(\'' + safeUrl + '\',\'' + escapeHtml(p.platform) + '\')" style="margin-right:4px">变量</button>' +
            '<button class="btn btn-small btn-danger" onclick="removePlugin(\'' + safeUrl + '\')">卸载</button>' +
          '</td></tr>';
      });
      html += '</tbody></table></div>';
      pluginListEl.innerHTML = html;
    });
  }
  loadPluginList();

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // 根据歌曲 qualities 计算可用的最高音质标签
  function topQuality(qualities) {
    if (!qualities || typeof qualities !== 'object') return null;
    var order = [
      { key: 'super', label: 'Hi-Res' },
      { key: 'high', label: 'FLAC' },
      { key: 'standard', label: '320K' },
      { key: 'low', label: '128K' }
    ];
    for (var i = 0; i < order.length; i++) {
      var q = qualities[order[i].key];
      // 有效音质需存在且带有实际信息（url/hash/size 等）
      if (q && (typeof q === 'string' || Object.keys(q).length > 0)) {
        return order[i];
      }
    }
    return null;
  }

  window.removePlugin = function (url) {
    if (!confirm('确认卸载此插件？')) return;
    ajax('DELETE', '/plugins', { url: url }, function (err, data) {
      if (err || !data || !data.success) {
        showStatus(document.getElementById('plugin-list'), '卸载失败', true);
      } else {
        loadPluginList();
      }
    });
  };

  window.togglePlugin = function (url, enabled) {
    ajax('PUT', '/plugins', { url: url, enabled: enabled }, function (err, data) {
      if (err || !data || !data.success) {
        showStatus(document.getElementById('plugin-list'), '操作失败', true);
      }
      loadPluginList();
    });
  };

  window.updatePlugin = function (url) {
    ajax('PUT', '/plugins/update', { url: url }, function (err, data) {
      if (err || !data) {
        showToast('更新失败（网络错误）', true);
        return;
      }
      if (data.error) {
        showToast(data.error, true);
        return;
      }
      if (data.success) {
        showToast(data.platform + ' 已从 v' + data.oldVersion + ' 更新到 v' + data.newVersion);
        loadPluginList();
      }
    });
  };

  function showToast(msg, isError) {
    var el = document.createElement('div');
    el.className = 'toast-message' + (isError ? ' toast-error' : '');
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () {
      el.classList.add('toast-fade');
      setTimeout(function () { el.remove(); }, 300);
    }, 2000);
  }


  // --- Settings: default quality ---
  var qualitySelect = document.getElementById('default-quality');
  var qualityStatus = document.getElementById('quality-status');
  var defaultQuality = 'standard';

  // --- Settings: host player takeover ---
  var hostTakeover = false;
  var takeoverCheckbox = document.getElementById('host-takeover');
  var takeoverStatus = document.getElementById('takeover-status');

  // --- Settings: UI font scale ---
  var uiScaleRange = document.getElementById('ui-scale');
  var uiScaleValue = document.getElementById('ui-scale-value');
  var uiScaleStatus = document.getElementById('ui-scale-status');
  var uiScale = 1;

  // 将缩放系数写入 --ui-scale（CSS 中所有 font-size 均以该变量缩放）
  function applyUiScale(v) {
    var s = (typeof v === 'number' && isFinite(v)) ? Math.min(1.6, Math.max(0.6, v)) : 1;
    uiScale = s;
    document.documentElement.style.setProperty('--ui-scale', String(s));
    if (uiScaleRange) uiScaleRange.value = String(s);
    if (uiScaleValue) uiScaleValue.textContent = Math.round(s * 100) + '%';
  }

  function loadSettings() {
    ajax('GET', '/settings', null, function (err, data) {
      if (err || !data) return;
      defaultQuality = data.defaultQuality || 'standard';
      qualitySelect.value = defaultQuality;
      hostTakeover = data.hostTakeover === true;
      if (takeoverCheckbox) takeoverCheckbox.checked = hostTakeover;
      applyUiScale(data.uiScale);
      syncHostStateOnLoad();
    });
  }

  qualitySelect.addEventListener('change', function () {
    var q = qualitySelect.value;
    ajax('PUT', '/settings', { defaultQuality: q }, function (err, data) {
      if (err || !data || !data.success) {
        qualityStatus.innerHTML = '<div class="message error-message">保存失败</div>';
        setTimeout(function () { qualityStatus.innerHTML = ''; }, 3000);
        return;
      }
      defaultQuality = q;
      qualityStatus.innerHTML = '<div class="message success-message">默认音质已保存为 ' + q + '</div>';
      setTimeout(function () { qualityStatus.innerHTML = ''; }, 3000);
    });
  });

  if (takeoverCheckbox) {
    takeoverCheckbox.addEventListener('change', function () {
      var on = takeoverCheckbox.checked;
      ajax('PUT', '/settings', { hostTakeover: on }, function (err, data) {
        if (err || !data || !data.success) {
          takeoverCheckbox.checked = !on;
          takeoverStatus.innerHTML = '<div class="message error-message">保存失败</div>';
          setTimeout(function () { takeoverStatus.innerHTML = ''; }, 3000);
          return;
        }
        hostTakeover = data.hostTakeover === true;
        takeoverCheckbox.checked = hostTakeover;
        takeoverStatus.innerHTML = '<div class="message success-message">宿主播放器接管已' + (hostTakeover ? '开启' : '关闭') + '</div>';
        setTimeout(function () { takeoverStatus.innerHTML = ''; }, 3000);
        if (!hostTakeover) deactivateHostSync();
      });
    });
  }

  if (uiScaleRange) {
    uiScaleRange.addEventListener('input', function () {
      applyUiScale(parseFloat(uiScaleRange.value));
    });
    uiScaleRange.addEventListener('change', function () {
      var s = parseFloat(uiScaleRange.value);
      applyUiScale(s);
      ajax('PUT', '/settings', { uiScale: s }, function (err, data) {
        if (err || !data || !data.success) {
          uiScaleStatus.innerHTML = '<div class="message error-message">保存失败</div>';
          setTimeout(function () { uiScaleStatus.innerHTML = ''; }, 3000);
          return;
        }
        applyUiScale(data.uiScale);
        uiScaleStatus.innerHTML = '<div class="message success-message">界面字号已保存为 ' + Math.round(data.uiScale * 100) + '%</div>';
        setTimeout(function () { uiScaleStatus.innerHTML = ''; }, 3000);
      });
    });
  }

  // 页面加载时加载设置
  loadSettings();

  // 设置 tab 显示时刷新设置
  document.querySelector('[data-tab="settings"]').addEventListener('click', function () {
    loadSettings();
    loadExternalEndpoint();
  });

  // --- 外部搜索接口地址 ---
  function loadExternalEndpoint() {
    var endpointInput = document.getElementById('external-endpoint');
    var methodEl = document.getElementById('external-method');
    var statusEl = document.getElementById('external-status');
    if (!endpointInput) return;
    ajax('GET', '/external/endpoint', null, function (err, data) {
      if (err || !data) {
        endpointInput.value = '加载失败';
        return;
      }
      endpointInput.value = data.endpoint || '';
      if (methodEl && data.method) methodEl.textContent = data.method;
    });
  }
  loadExternalEndpoint();

  window.copyExternalEndpoint = function () {
    var input = document.getElementById('external-endpoint');
    var statusEl = document.getElementById('external-status');
    if (!input || !input.value) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(input.value).then(function () {
        showStatus(statusEl, '已复制到剪贴板', false);
        setTimeout(function () { statusEl.innerHTML = ''; }, 2000);
      }, function () {
        input.select();
        showStatus(statusEl, '请按 Ctrl+C 复制', false);
      });
    } else {
      input.select();
      try { document.execCommand('copy'); showStatus(statusEl, '已复制到剪贴板', false); }
      catch (e) { showStatus(statusEl, '请按 Ctrl+C 复制', false); }
      setTimeout(function () { statusEl.innerHTML = ''; }, 2000);
    }
  };

  // --- Add plugin（弹窗：URL + 本地文件上传） ---
  var addPluginStatus = document.getElementById('add-plugin-status');
  var selectedFile = null;

  window.openAddPluginModal = function () {
    document.getElementById('add-plugin-modal').style.display = 'flex';
    document.getElementById('plugin-url-input').value = '';
    document.getElementById('plugin-file-name').textContent = '';
    document.getElementById('plugin-upload-btn').style.display = 'none';
    document.getElementById('plugin-file-input').value = '';
    selectedFile = null;
    if (addPluginStatus) addPluginStatus.innerHTML = '';
  };

  window.closeAddPluginModal = function () {
    document.getElementById('add-plugin-modal').style.display = 'none';
  };

  document.getElementById('add-plugin-modal').addEventListener('click', function (e) {
    if (e.target === this) closeAddPluginModal();
  });

  // URL 安装
  function installPlugin(url, force) {
    var btn = document.getElementById('plugin-url-btn');
    btn.disabled = true;
    showStatus(addPluginStatus, '正在安装...', false);
    ajax('POST', '/plugins', { url: url, force: force === true }, function (err, data) {
      btn.disabled = false;
      if (err || !data) {
        showStatus(addPluginStatus, '添加失败（网络错误）', true);
        return;
      }
      if (data.useForce) {
        if (confirm('该插件已安装，是否覆盖更新？')) {
          installPlugin(url, true);
        } else {
          showStatus(addPluginStatus, '已取消', true);
        }
        return;
      }
      if (!data.success) {
        showStatus(addPluginStatus, data.error || '添加失败', true);
        return;
      }
      showStatus(addPluginStatus, '插件 ' + data.platform + ' v' + data.version + ' 安装成功！');
      document.getElementById('plugin-url-input').value = '';
      loadPluginList();
    });
  }

  window.installFromUrl = function () {
    var input = document.getElementById('plugin-url-input');
    var url = (input.value || '').trim();
    if (!url) {
      showStatus(addPluginStatus, '请输入插件 URL', true);
      return;
    }
    installPlugin(url, false);
  };

  document.getElementById('plugin-url-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') installFromUrl();
  });

  // 文件上传：点击选择
  var dropZone = document.getElementById('plugin-drop-zone');
  var fileInput = document.getElementById('plugin-file-input');
  var fileNameEl = document.getElementById('plugin-file-name');
  var uploadBtn = document.getElementById('plugin-upload-btn');

  dropZone.addEventListener('click', function () {
    fileInput.click();
  });

  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) {
      handleFile(fileInput.files[0]);
    }
  });

  // 拖拽支持
  dropZone.addEventListener('dragover', function (e) {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone.addEventListener('dragleave', function () {
    dropZone.classList.remove('dragover');
  });
  dropZone.addEventListener('drop', function (e) {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFile(e.dataTransfer.files[0]);
    }
  });

  function handleFile(file) {
    // 校验文件类型
    var name = file.name || '';
    if (!/\.js$/i.test(name) && file.type !== 'text/javascript') {
      showStatus(addPluginStatus, '请选择 .js 文件', true);
      return;
    }
    selectedFile = file;
    fileNameEl.textContent = name + ' (' + formatSize(file.size) + ')';
    uploadBtn.style.display = '';
    if (addPluginStatus) addPluginStatus.innerHTML = '';
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  // 从本地文件安装
  window.installFromFile = function () {
    if (!selectedFile) {
      showStatus(addPluginStatus, '请先选择文件', true);
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var code = String(reader.result || '');
      if (!code) {
        showStatus(addPluginStatus, '文件内容为空', true);
        return;
      }
      uploadBtn.disabled = true;
      showStatus(addPluginStatus, '正在安装...', false);
      ajax('POST', '/plugins', { code: code, force: false }, function (err, data) {
        uploadBtn.disabled = false;
        if (err || !data) {
          showStatus(addPluginStatus, '添加失败（网络错误）', true);
          return;
        }
        if (data.useForce) {
          if (confirm('该插件已安装，是否覆盖更新？')) {
            // 覆盖更新
            uploadBtn.disabled = true;
            showStatus(addPluginStatus, '正在安装...', false);
            ajax('POST', '/plugins', { code: code, force: true }, function (e2, d2) {
              uploadBtn.disabled = false;
              if (e2 || !d2 || !d2.success) {
                showStatus(addPluginStatus, (d2 && d2.error) || '添加失败', true);
                return;
              }
              showStatus(addPluginStatus, '插件 ' + d2.platform + ' v' + d2.version + ' 安装成功！');
              selectedFile = null;
              fileNameEl.textContent = '';
              uploadBtn.style.display = 'none';
              fileInput.value = '';
              loadPluginList();
            });
          } else {
            showStatus(addPluginStatus, '已取消', true);
          }
          return;
        }
        if (!data.success) {
          showStatus(addPluginStatus, data.error || '添加失败', true);
          return;
        }
        showStatus(addPluginStatus, '插件 ' + data.platform + ' v' + data.version + ' 安装成功！');
        selectedFile = null;
        fileNameEl.textContent = '';
        uploadBtn.style.display = 'none';
        fileInput.value = '';
        loadPluginList();
      });
    };
    reader.onerror = function () {
      showStatus(addPluginStatus, '读取文件失败', true);
    };
    reader.readAsText(selectedFile);
  };

  // --- Hot songs (cached, 5min TTL) ---
  var hotSongsEl = document.getElementById('hot-songs');
  var hotSongsGrid = document.getElementById('hot-songs-grid');
  var searchBackBtn = document.getElementById('search-back-btn');
  var searchResultsWrap = document.getElementById('search-results-wrap');
  var _hotCache = { songs: null, ts: 0 };

  function loadHotSongs(force) {
    if (!force && _hotCache.songs && Date.now() - _hotCache.ts < 300000) {
      hotSongsGrid.innerHTML = _hotCache.html;
      window._hotSongs = _hotCache.songs;
      hotSongsEl.style.display = _hotCache.songs.length ? '' : 'none';
      return;
    }
    hotSongsGrid.innerHTML = '<div class="empty-state" style="padding:12px">加载中...</div>';
    hotSongsEl.style.display = '';
    ajax('GET', '/top-lists', null, function (err, data) {
      if (err || !data) {
        if (!_hotCache.songs) hotSongsEl.style.display = 'none';
        return;
      }
      var groups = data.groups || [];
      if (groups.length === 0 || !groups[0].items || groups[0].items.length === 0) {
        if (!_hotCache.songs) hotSongsEl.style.display = 'none';
        return;
      }
      var firstGroup = groups[0];
      var firstItem = firstGroup.items[0];
      var platform = firstGroup.platform;
      var id = firstItem.id;
      ajax('GET', '/top-list-detail?platform=' + encodeURIComponent(platform) + '&id=' + encodeURIComponent(id) + '&page=1&pageSize=50', null, function (err2, data2) {
        if (err2 || !data2) {
          if (!_hotCache.songs) hotSongsEl.style.display = 'none';
          return;
        }
        var songs = (data2.songs || []).slice(0, 20);
        if (songs.length === 0) {
          if (!_hotCache.songs) hotSongsEl.style.display = 'none';
          return;
        }
        var html = '';
        songs.forEach(function (item, i) {
          var artist = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
          var cover = item.artwork || '';
          var coverHtml = cover
            ? '<img class="hot-song-cover" src="' + escapeHtml(cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline-flex\'" /><span class="song-cover-fallback" style="display:none">♫</span>'
            : '<span class="song-cover-fallback">♫</span>';
          html += '<div class="hot-song-item" onclick="searchHotSong(' + i + ')" title="点击搜索该歌曲">' +
            coverHtml +
            '<div class="hot-song-info">' +
              '<div class="hot-song-title">' + escapeHtml(item.title) + '</div>' +
              '<div class="hot-song-artist">' + escapeHtml(artist) + '</div>' +
            '</div>' +
            durationTag(item.duration) +
          '</div>';
        });
        _hotCache.songs = songs;
        _hotCache.html = html;
        _hotCache.ts = Date.now();
        hotSongsGrid.innerHTML = html;
        window._hotSongs = songs;
        hotSongsEl.style.display = '';
      });
    });
  }

  window.heroPlay = function () { searchHotSong(0); };

  window.searchHotSong = function (idx) {
    var songs = window._hotSongs;
    if (!songs || !songs[idx]) return;
    searchKeyword.value = songs[idx].title;
    startSearch();
  };

  searchBackBtn.addEventListener('click', function () {
    hotSongsEl.style.display = '';
    searchResultsWrap.style.display = 'none';
    searchState.end = true;
  });

  // --- Search with pagination ---
  var searchBtn = document.getElementById('search-btn');
  var searchKeyword = document.getElementById('search-keyword');
  var searchResults = document.getElementById('search-results');
  var searchLoader = document.getElementById('search-loader');
  var searchSourceTabs = document.getElementById('search-source-tabs');

  var lastResults = [];
  var searchState = { query: '', platform: '', type: 'music', page: 1, loading: false, end: true, requestId: 0 };

  function getSearchPlatforms() {
    var seen = {};
    return (window._allPlugins || []).filter(function (p) {
      return p.enabled !== false && p.capabilities && p.capabilities.search;
    }).map(function (p) {
      return p.platform;
    }).filter(function (platform) {
      if (!platform || seen[platform]) return false;
      seen[platform] = true;
      return true;
    });
  }

  function resetSearchForPlatform(platform) {
    searchState.requestId++;
    searchState.platform = platform;
    searchState.page = 1;
    searchState.loading = false;
    searchState.end = false;
    lastResults = [];
    searchBtn.disabled = true;
    searchResults.innerHTML = '<div class="empty-state">搜索中...</div>';
    loadSearchPage();
  }

  function renderSearchSourceTabs(platforms) {
    var html = '';
    platforms.forEach(function (platform, index) {
      html += '<span class="rank-tab' + (index === 0 ? ' active' : '') + '" data-search-platform="' + escapeHtml(platform) + '">' + escapeHtml(platform) + '</span>';
    });
    searchSourceTabs.innerHTML = html;
    Array.from(searchSourceTabs.children).forEach(function (tab) {
      tab.addEventListener('click', function () {
        var platform = tab.getAttribute('data-search-platform');
        if (platform === searchState.platform) return;
        var active = searchSourceTabs.querySelector('.active');
        if (active) active.classList.remove('active');
        tab.classList.add('active');
        resetSearchForPlatform(platform);
      });
    });
  }

  function songloftApiUrl(path) {
    var auth = JSON.parse(localStorage.getItem('songloft-auth') || '{}');
    var token = auth.accessToken || '';
    if (token) {
      path += (path.indexOf('?') === -1 ? '?' : '&') + 'access_token=' + encodeURIComponent(token);
    }
    return path;
  }

  // --- 歌单选择弹窗 ---
  var _pickerState = { idx: -1, rowId: '', playlistId: null };

  // 实际的导入逻辑（不弹窗）
  function normalizeDuration(d) {
    if (d == null) return 0;
    // 处理 "mm:ss" / "hh:mm:ss" 字符串格式
    if (typeof d === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(d.trim())) {
      var parts = d.trim().split(':').map(Number);
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
    var n = parseFloat(d) || 0;
    if (n <= 0) return 0;
    if (n > 600) n = n / 1000;
    return Math.round(n);
  }

  function doImport(item, btn, playlistId, cb) {
    var duration = normalizeDuration(item.duration);
    var payload = [{
      title: item.title || '',
      artist: Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || ''),
      album: item.album || '',
      cover_url: item.artwork || '',
      url: '',
      duration: duration,
      dedup_key: item.id ? (item.platform + ':' + item.id) : '',
      plugin_entry_path: 'musicfree-adapter',
      source_data: JSON.stringify(item)
    }];
    ajax('POST', '/lyric', { musicItem: item }, function (err, data) {
      var lyricText = '';
      if (!err && data && data.rawLrc) lyricText = data.rawLrc;
      payload[0].lyric = lyricText;
      var xhr = new XMLHttpRequest();
      xhr.open('POST', songloftApiUrl('/api/v1/songs/remote'), true);
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = function () {
        if (btn) { btn.disabled = false; btn.textContent = '导入'; }
        try {
          var r = JSON.parse(xhr.responseText);
          if (xhr.status === 201 && r.count > 0) {
            if (btn) { btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
            // 如果选择了歌单，添加歌曲到歌单
            if (playlistId && r.songs && r.songs.length > 0) {
              addSongsToPlaylist(playlistId, r.songs.map(function(s){return s.id;}));
            }
            if (cb) cb(null, r);
          } else {
            if (cb) cb(new Error('导入失败'), null);
          }
        } catch (e) { if (cb) cb(e, null); }
      };
      xhr.onerror = function () {
        if (btn) { btn.disabled = false; btn.textContent = '导入'; }
        if (cb) cb(new Error('Network error'), null);
      };
      xhr.send(JSON.stringify(payload));
    });
  }

  function addSongsToPlaylist(playlistId, songIds) {
    var xhr = new XMLHttpRequest();
    xhr.open('POST', songloftApiUrl('/api/v1/playlists/' + playlistId + '/songs'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(JSON.stringify({ song_ids: songIds }));
  }

  window.importToSongloft = function (idx, rowId) {
    var fromRank = rowId && rowId.indexOf('rank-song-') === 0;
    var fromHs = rowId && rowId.indexOf('hs-song-') === 0;
    var item;
    if (fromRank) {
      item = window._rankSongs && window._rankSongs[idx] ? window._rankSongs[idx] : lastResults[idx];
    } else if (fromHs) {
      item = window._hsSongs && window._hsSongs[idx] ? window._hsSongs[idx] : lastResults[idx];
    } else {
      item = lastResults[idx] ? lastResults[idx] : (window._rankSongs && window._rankSongs[idx]);
    }
    if (!item) return;
    _pickerState.idx = idx;
    _pickerState.rowId = rowId;
    _pickerState.playlistId = null;

    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';

    // 获取歌单列表
    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  };

  function renderPlaylistList(playlists) {
    var listEl = document.getElementById('playlist-list');
    if (!playlists || playlists.length === 0) {
      listEl.innerHTML = '<div class="empty-state">暂无歌单</div>';
      return;
    }
    var html = '';
    html += '<label class="playlist-item selected" data-plid="">' +
      '<input type="radio" name="playlist-radio" value="" checked onchange="selectPlaylist(this.value)" />' +
      '<span class="pli-name" style="color:var(--text-sub)">不导入歌单</span></label>';
    playlists.forEach(function (pl) {
      html += '<label class="playlist-item" data-plid="' + pl.id + '">' +
        '<input type="radio" name="playlist-radio" value="' + pl.id + '" onchange="selectPlaylist(this.value)" />' +
        '<span class="pli-name">' + escapeHtml(pl.name || '未命名') + '</span>' +
        '<span class="pli-count">' + (pl.song_count || 0) + ' 首</span></label>';
    });
    html += '<label class="playlist-item" data-plid="new" style="border-top:1px solid var(--border);margin-top:4px;color:var(--primary)">' +
      '<input type="radio" name="playlist-radio" value="new" onchange="selectPlaylist(this.value)" />' +
      '<span class="pli-name">+ 创建新歌单</span></label>';
    listEl.innerHTML = html;
  }

  window.selectPlaylist = function (val) {
    _pickerState.playlistId = val || null;
    var items = document.querySelectorAll('#playlist-list .playlist-item');
    items.forEach(function (el) {
      el.classList.remove('selected');
      if (el.getAttribute('data-plid') === String(val)) {
        el.classList.add('selected');
      }
    });
    var nameArea = document.getElementById('playlist-new-name-area');
    if (val === 'new') {
      nameArea.style.display = '';
      document.getElementById('playlist-new-name').focus();
    } else {
      nameArea.style.display = 'none';
    }
  };

  window.confirmPlaylistImport = function () {
    var idx = _pickerState.idx;
    var rowId = _pickerState.rowId;
    var playlistId = _pickerState.playlistId;

    if (playlistId === 'new') {
      var name = document.getElementById('playlist-new-name').value.trim();
      if (!name) { alert('请输入歌单名称'); return; }
    }
    closePlaylistModal();

    var fromRank = rowId && rowId.indexOf('rank-song-') === 0;
    var fromHs = rowId && rowId.indexOf('hs-song-') === 0;
    var item;
    if (fromRank) {
      item = window._rankSongs && window._rankSongs[idx] ? window._rankSongs[idx] : lastResults[idx];
    } else if (fromHs) {
      item = window._hsSongs && window._hsSongs[idx] ? window._hsSongs[idx] : lastResults[idx];
    } else {
      item = lastResults[idx] ? lastResults[idx] : (window._rankSongs && window._rankSongs[idx]);
    }
    if (!item) return;
    var btn = rowId ? document.querySelector('#' + rowId + ' .btn-import') : null;

    if (playlistId === 'new') {
      btn.disabled = true;
      btn.textContent = '创建歌单...';
      var xhr = new XMLHttpRequest();
      xhr.open('POST', songloftApiUrl('/api/v1/playlists'), true);
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = function () {
        try {
          var pl = JSON.parse(xhr.responseText);
          if (xhr.status === 201 && pl.id) {
            btn.textContent = '导入中...';
            doImport(item, btn, pl.id);
          } else {
            if (btn) { btn.disabled = false; btn.textContent = '导入'; }
          }
        } catch (e) {
          if (btn) { btn.disabled = false; btn.textContent = '导入'; }
        }
      };
      xhr.onerror = function () {
        if (btn) { btn.disabled = false; btn.textContent = '导入'; }
      };
      xhr.send(JSON.stringify({ name: name, type: 'normal' }));
    } else {
      if (btn) { btn.disabled = true; btn.textContent = '导入中...'; }
      doImport(item, btn, playlistId);
    }
  };

  window.closePlaylistModal = function () {
    document.getElementById('playlist-modal').style.display = 'none';
  };

  // 点击遮罩层关闭弹窗
  document.getElementById('playlist-modal').addEventListener('click', function (e) {
    if (e.target === this) closePlaylistModal();
  });

  // 时长小标签：数字秒或 "mm:ss" 字符串均兼容，无效/未知返回空串
  function durationTag(sec) {
    var s = Number(sec);
    if (!isFinite(s) || s <= 0) {
      if (typeof sec === 'string' && /^\d{1,2}:\d{1,2}(:\d{1,2})?$/.test(sec.trim())) {
        var parts = sec.trim().split(':').map(Number);
        s = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
      } else return '';
    }
    s = Math.floor(s);
    var m = Math.floor(s / 60), r = s % 60;
    return '<span class="duration-tag">' + m + ':' + (r < 10 ? '0' : '') + r + '</span>';
  }

  function renderSearchRows(items, startIdx) {
    var html = '';
    items.forEach(function (item, i) {
      var idx = startIdx + i;
      var artist = Array.isArray(item.artist) ? item.artist.join(', ') : item.artist;
      var q = topQuality(item.qualities);
      var qTag = q ? '<span class="quality-tag q-' + q.key + '">' + q.label + '</span>' : '';
      var cover = item.artwork || '';
      var coverHtml = cover
        ? '<img class="song-cover" src="' + escapeHtml(cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline-flex\'" /><span class="song-cover-fallback" style="display:none">♫</span>'
        : '<span class="song-cover-fallback">♫</span>';
      html += '<tr id="song-row-' + idx + '">' +
        '<td class="col-cover">' + coverHtml + '</td>' +
        '<td><div class="cell-title"><span class="cell-name">' + escapeHtml(item.title) + '</span>' + qTag + durationTag(item.duration) + '</div>' +
          '<div class="cell-sub">' + escapeHtml(artist) + ' · ' + escapeHtml(item.platform) + '</div></td>' +
        '<td class="col-artist">' + escapeHtml(artist) + '</td>' +
        '<td class="col-platform">' + escapeHtml(item.platform) + '</td>' +
        '<td class="col-op">' +
          '<button class="btn btn-small btn-primary btn-play" onclick="playSong(' + idx + ')" style="margin-right:4px">播放</button>' +
          '<button class="btn btn-small btn-import" onclick="importToSongloft(' + idx + ',\'song-row-' + idx + '\')">导入</button>' +
        '</td></tr>';
    });
    return html;
  }

  function loadSearchPage() {
    if (searchState.loading || searchState.end) return;
    searchState.loading = true;

    var requestId = searchState.requestId;
    var requestedPage = searchState.page;
    // 首次加载时结果区已有「搜索中...」提示，仅翻页加载才显示底部「加载更多...」，避免两个提示叠在一起
    searchLoader.style.display = requestedPage === 1 ? 'none' : '';
    var platformParam = searchState.platform ? '&platform=' + encodeURIComponent(searchState.platform) : '';

    // URL 中拼接 type 参数
    var url = '/search?q=' + encodeURIComponent(searchState.query) + '&page=' + requestedPage + '&type=' + searchState.type + platformParam;

    ajax('GET', url, null, function (err, data) {
      if (requestId !== searchState.requestId) return;
      searchState.loading = false;
      searchLoader.style.display = 'none';
      if (err || !data) {
        if (requestedPage === 1) { searchResults.innerHTML = '<div class="message error-message">搜索失败</div>'; searchBtn.disabled = false; }
        return;
      }
      var items = data.data || [];
      if (items.length === 0) {
        searchState.end = true;
        if (requestedPage === 1) { searchResults.innerHTML = '<div class="empty-state">未找到相关结果</div>'; searchBtn.disabled = false; }
        return;
      }
      if (requestedPage === 1) searchBtn.disabled = false;

      // 根据搜索类型决定渲染方式
      if (searchState.type === 'music') {
        if (requestedPage === 1) {
          searchResults.innerHTML = '<div class="table-wrap"><table class="data-table songs"><thead><tr><th class="col-cover"></th><th>歌曲名</th><th class="col-artist">艺术家</th><th class="col-platform">来源平台</th><th></th></tr></thead><tbody>';
        }
        var tbody = searchResults.querySelector('tbody');
        if (tbody) {
          tbody.insertAdjacentHTML('beforeend', renderSearchRows(items, lastResults.length));
        }
      } else if (searchState.type === 'sheet') {
        if (requestedPage === 1) {
          searchResults.innerHTML = '<div class="rank-grid" id="search-sheet-grid"></div>';
        }
        var grid = document.getElementById('search-sheet-grid');
        if (grid) {
          var html = '';
          items.forEach(function (item) {
            var safeName = escapeHtml(item.title || '未知歌单');
            var safeDesc = escapeHtml(item.author || item.description || '');
            var cover = item.coverImg || item.artwork || '';
            var dataAttrs = 'data-platform="' + escapeHtml(item.platform || '') + '"' +
              ' data-id="' + escapeHtml(item.id || '') + '"' +
              ' data-title="' + safeName + '"';

            var extraKeys = [];
            for (var k in item) {
              if (['id', 'title', 'description', 'coverImg', 'artwork', 'platform', 'author'].indexOf(k) === -1) {
                extraKeys.push(k + '=' + encodeURIComponent(String(item[k])));
              }
            }
            dataAttrs += ' data-extra="' + escapeHtml(extraKeys.join('&')) + '"';

            // 直接复用 openHotSheet 点击事件，因为它也是用于查看歌单详情的
            html += '<div class="rank-card" onclick="openHotSheet(this)" ' + dataAttrs + '>' +
              '<img class="rank-card-cover" src="' + (cover || '') + '" alt="' + safeName + '" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
              '<div class="rank-card-cover rank-card-cover-fallback" style="display:' + (cover ? 'none' : 'flex') + '"><span class="material-symbols-outlined">queue_music</span></div>' +
              '<div class="rank-card-body"><h3>' + safeName + '</h3><p>' + safeDesc + '</p></div></div>';
          });
          grid.insertAdjacentHTML('beforeend', html);
        }
      }

      Array.prototype.push.apply(lastResults, items);
      searchState.page = requestedPage + 1;
      if (data.isEnd) searchState.end = true;
    });
  }

  function startSearch() {
    var q = searchKeyword.value.trim();
    if (!q) {
      searchResults.innerHTML = '<div class="empty-state">请输入搜索关键词</div>';
      return;
    }

    // 获取下拉框中选择的搜索类型（单曲 or 歌单）
    var typeSelect = document.getElementById('search-type');
    searchState.type = typeSelect ? typeSelect.value : 'music';

    // 无可用插件时直接提示
    if (noPluginTip && noPluginTip.style.display !== 'none') {
      searchResults.innerHTML = '<div class="empty-state">请先到「设置」页面安装并启用插件，<a href="javascript:goToSettings()" style="color:var(--primary)">前往设置</a></div>';
      return;
    }
    hotSongsEl.style.display = 'none';
    searchResultsWrap.style.display = '';
    searchState.query = q;

    // 构建音源标签
    var platforms = getSearchPlatforms();
    renderSearchSourceTabs(platforms);

    searchState.requestId++;
    searchState.platform = platforms[0] || '';
    searchState.page = 1;
    searchState.loading = false;
    searchState.end = false;
    lastResults = [];
    searchBtn.disabled = true;
    searchResults.innerHTML = '<div class="empty-state">搜索中...</div>';
    loadSearchPage();
  }

  searchBtn.addEventListener('click', startSearch);

  searchKeyword.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') startSearch();
  });

  // 无限滚动：滚动到底部自动加载
  window.addEventListener('scroll', function () {
    if (searchState.end || searchState.loading) return;
    if (searchResultsWrap.style.display === 'none') return;
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 100) {
      loadSearchPage();
    }
  });

  // --- 全局播放器 ---
  var player = document.getElementById('global-player');
  var gpCover = document.getElementById('gp-cover');
  var gpTitle = document.getElementById('gp-title');
  var gpArtist = document.getElementById('gp-artist');
  var gpAudio = document.getElementById('gp-audio');
  var gpGlow = document.getElementById('gp-glow');

  // 统一设置播放条封面：同时更新封面色氛围层（氛围层只做装饰，取不到图就淡出）
  function setBarCover(url) {
    gpCover.src = url || '';
    if (!gpGlow) return;
    if (url) {
      gpGlow.style.backgroundImage = 'url("' + String(url).replace(/"/g, '%22') + '")';
      gpGlow.removeAttribute('data-empty');
    } else {
      gpGlow.style.backgroundImage = '';
      gpGlow.setAttribute('data-empty', '1');
    }
  }

  var currentIdx = -1;
  var lrcLines = [];
  // 歌词是否带时间轴（LRC）：纯文本歌词只静态列出，不做逐行高亮与跳转
  var lrcSynced = false;
  // 歌词请求令牌：切歌时自增，异步返回的旧歌词据此丢弃，避免串到下一首
  var lyricToken = 0;
  // 歌词来源标签（音源歌词 / 宿主歌词）
  var lyricSource = '';

  // --- 歌词页 ---
  var lyPageEl = document.getElementById('lyric-page');
  var lyBgEl = document.getElementById('ly-bg');
  var lyCoverEl = document.getElementById('ly-cover');
  var lyTitleEl = document.getElementById('ly-title');
  var lyArtistEl = document.getElementById('ly-artist');
  var lySrcEl = document.getElementById('ly-src');
  var lyLinesEl = document.getElementById('ly-lines');
  var lySeekEl = document.getElementById('ly-seek');
  var lyCurEl = document.getElementById('ly-cur');
  var lyDurEl = document.getElementById('ly-dur');
  var lyPlayEl = document.getElementById('ly-play');
  var lyCloseEl = document.getElementById('ly-close');
  var lyPrevEl = document.getElementById('ly-prev');
  var lyNextEl = document.getElementById('ly-next');
  var lyricPageOpen = false;
  var seekingLyric = false;
  var lyricActive = -1;

  function newLyricToken() { return ++lyricToken; }

  // 图标统一走 Material Symbols：此处只切换字形名，尺寸/配色交给 CSS
  function setPlayIcon(btn, playing) {
    if (!btn) return;
    var icon = btn.querySelector('.material-symbols-outlined') || btn;
    icon.textContent = playing ? 'pause' : 'play_arrow';
    // 播放态挂在播放条上，CSS 据此显示封面左下角的均衡器徽标
    if (player) player.classList.toggle('playing', !!playing);
  }

  // --- 播放模式 / 音量（播放条与歌词页共用；宿主 API 支持 setPlayMode / setVolume）---
  var PLAY_MODE_ICONS = {
    order: 'format_list_numbered', loop: 'repeat', single: 'repeat_one',
    random: 'shuffle', singlePlay: 'looks_one'
  };
  var PLAY_MODE_LABELS = {
    order: '顺序播放', loop: '列表循环', single: '单曲循环',
    random: '随机播放', singlePlay: '播完停止'
  };
  var currentPlayMode = 'order';
  var currentVolume = 50;
  var volPrev = 50;
  var volDragging = false;
  var volDragEndAt = 0;       // 松手时刻：这段时间内忽略宿主回传，避免滑块被拽回
  var volRafPending = false;  // 音量下发已排入下一帧
  var volPendingValue = 50;   // 待下发的音量（rAF 合并后只发最新值）
  var volIdleTimer = null;
  var volHoverTimer = null;   // 桌面 mouseleave 的延时收起（500ms 内回到滑杆就不收）

  // ── iOS / WebKit 音量兼容 ─────────────────────────────────────────────
  // Safari（以及 iOS 上所有浏览器内核）把 HTMLMediaElement.volume 做成只读：
  // 赋值不报错但完全不生效、读回来恒为 1。唯一能连续调音量的途径是把
  // <audio> 接到 Web Audio 的 GainNode 上，用 gain 当音量。
  var volNeedsGain = false;   // 本环境 audio.volume 不可写，需要走 GainNode
  var volCtx = null;          // AudioContext
  var volGain = null;         // GainNode（真正控制音量）
  var volAnalyser = null;     // 仅用于探测链路是否被 CORS 静音
  var volGainBroken = false;  // 建链失败或判定被静音，已回退，不再尝试
  var volTouchMode = false;   // 触屏（无 hover）：滑杆改成点击展开

  // 探测 volume 是否可写：写一个明显不同的值再读回来即可判定。
  (function probeVolumeWritable() {
    try {
      var v0 = gpAudio.volume;
      gpAudio.volume = 0.37;
      volNeedsGain = Math.abs(gpAudio.volume - 0.37) > 0.02;
      gpAudio.volume = v0;
    } catch (e) {
      volNeedsGain = true;
    }
  })();

  try {
    volTouchMode = !!(window.matchMedia && window.matchMedia('(hover: none)').matches);
  } catch (e) { volTouchMode = false; }

  var modeMenuEl = document.getElementById('gp-mode-menu');
  var modeBtns = [
    document.getElementById('gp-hp-mode'),
    document.getElementById('gpm-mode'),
    document.getElementById('ly-mode')
  ];
  var volBtns = [
    document.getElementById('gp-hp-vol-btn'),
    document.getElementById('ly-vol-btn')
  ];
  var volSliders = [
    document.getElementById('gp-hp-vol')
  ];

  function setPlayModeIcon(mode) {
    currentPlayMode = PLAY_MODE_ICONS[mode] ? mode : 'order';
    var icon = PLAY_MODE_ICONS[currentPlayMode];
    modeBtns.forEach(function (b) {
      if (!b) return;
      var i = b.querySelector('.material-symbols-outlined');
      if (i) i.textContent = icon;
      b.title = '播放模式：' + PLAY_MODE_LABELS[currentPlayMode];
      b.classList.toggle('active', currentPlayMode !== 'order');
    });
    if (modeMenuEl) {
      var items = modeMenuEl.querySelectorAll('.hp-menu-item');
      for (var k = 0; k < items.length; k++) {
        items[k].classList.toggle('active', items[k].getAttribute('data-mode') === currentPlayMode);
      }
    }
  }

  function applyPlayMode(mode) {
    if (!PLAY_MODE_ICONS[mode]) return;
    setPlayModeIcon(mode);
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player && sp.player.setPlayMode) Promise.resolve(sp.player.setPlayMode(mode)).catch(function () {});
    }
  }

  function volumeIconName(v) {
    if (v <= 0) return 'volume_off';
    if (v < 30) return 'volume_mute';
    if (v < 70) return 'volume_down';
    return 'volume_up';
  }

  // 图标与提示只在真正变化时写 DOM：拖动时每帧刷无障碍树会明显掉帧
  function paintVolumeIcon() {
    var icon = volumeIconName(currentVolume);
    var tip = currentVolume > 0 ? '静音' : '取消静音';
    volBtns.forEach(function (b) {
      if (!b) return;
      var i = b.querySelector('.material-symbols-outlined');
      if (i && i.textContent !== icon) i.textContent = icon;
      if (b.title !== tip) b.title = tip;
    });
  }

  function paintVolumeSlider() {
    var pct = Math.round(currentVolume) + '%';
    volSliders.forEach(function (s) {
      if (!s) return;
      // 拖动中不回写 value：回写会打断原生拖拽手势（表现为滑块被拽回去）
      if (!volDragging && Number(s.value) !== Math.round(currentVolume)) {
        s.value = Math.round(currentVolume);
      }
      s.style.setProperty('--vol', pct);
    });
  }

  // fromHost = 宿主回传。拖动中与松手后 320ms 内一律忽略：
  // 宿主那边稍旧的音量若写回来，滑块会被拽回去，手感就是「拖不动 / 回弹」。
  function setVolumeUI(v, fromHost) {
    if (fromHost === true && (volDragging || Date.now() - volDragEndAt < 320)) return;
    currentVolume = Math.max(0, Math.min(100, Number(v) || 0));
    paintVolumeIcon();
    paintVolumeSlider();
  }

  // 建链必须在用户手势的同步栈里调用：iOS 只允许在手势中创建/恢复 AudioContext。
  // 放到 rAF / setTimeout 回调里建，context 会一直 suspended（等于没声音）。
  function ensureGainChain() {
    if (volGain || volGainBroken) return !!volGain;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { volGainBroken = true; return false; }
    try {
      volCtx = new AC();
      var src = volCtx.createMediaElementSource(gpAudio);
      volGain = volCtx.createGain();
      volGain.gain.value = Math.max(0, Math.min(1, currentVolume / 100));
      volAnalyser = volCtx.createAnalyser();
      volAnalyser.fftSize = 256;
      src.connect(volGain);
      volGain.connect(volAnalyser);
      volAnalyser.connect(volCtx.destination);
      if (volCtx.state === 'suspended' && volCtx.resume) {
        try { volCtx.resume(); } catch (e) { /* 留给下一次手势 */ }
      }
      return true;
    } catch (e) {
      volGainBroken = true;
      volGain = null; volCtx = null; volAnalyser = null;
      return false;
    }
  }

  // createMediaElementSource 遇上「跨域且没 CORS 头」的音频会直接输出静音 ——
  // 那比「音量调不动」更糟（声音直接没了）。所以建链后探一段波形：
  // 正在播放、音量不为 0，但采样全零 ⇒ 判定被 CORS 静音，拆链并重建 <audio>。
  function verifyGainChain() {
    if (!volAnalyser || volGainBroken) return;
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      if (!volAnalyser || volGainBroken) { clearInterval(timer); return; }
      if (tries > 12) { clearInterval(timer); return; }
      if (gpAudio.paused || gpAudio.muted || currentVolume <= 0) return;
      if (!volCtx || volCtx.state !== 'running') {
        if (volCtx && volCtx.resume) { try { volCtx.resume(); } catch (e) { /* ignore */ } }
        return;
      }
      var buf = new Uint8Array(volAnalyser.fftSize);
      volAnalyser.getByteTimeDomainData(buf);
      var peak = 0;
      for (var i = 0; i < buf.length; i++) {
        var d = buf[i] - 128;
        if (d < 0) d = -d;
        if (d > peak) peak = d;
      }
      if (peak > 0) { clearInterval(timer); return; }   // 有波形，链路正常
      if (tries >= 5) { clearInterval(timer); rollbackGainChain(); }
    }, 260);
  }

  function rollbackGainChain() {
    volGainBroken = true;
    try { if (volGain) volGain.disconnect(); } catch (e) { /* ignore */ }
    try { if (volAnalyser) volAnalyser.disconnect(); } catch (e) { /* ignore */ }
    try { if (volCtx && volCtx.close) volCtx.close(); } catch (e) { /* ignore */ }
    volGain = null; volAnalyser = null; volCtx = null;
    // 元素一旦接过 AudioContext 就回不到默认输出了，只能换一个新的
    rebuildAudioElement();
  }

  function maybeBuildGainChain() {
    if (!volNeedsGain || volGain || volGainBroken) return;
    if (ensureGainChain()) verifyGainChain();
  }

  // 本地 <audio> 的音量下发（含 iOS 的 GainNode 分支）
  function applyLocalVolume(target) {
    var v = Math.max(0, Math.min(1, target / 100));
    try { gpAudio.volume = v; } catch (e) { /* iOS 上无效，忽略 */ }
    if (!volNeedsGain || volGainBroken || !volGain) return;
    try { volGain.gain.value = v; } catch (e) { /* ignore */ }
  }

  // 真正下发音量。拖动时靠 rAF 合并，一帧最多一次 setVolume，
  // 避免几十次跨进程调用把宿主消息队列打满、手感发滞。
  function flushVolume() {
    volRafPending = false;
    var target = volPendingValue;
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player && sp.player.setVolume) {
        Promise.resolve(sp.player.setVolume(target)).catch(function () {
          // 宿主拒绝了（iOS WebView 未实现 / 调用失败）就退回本地控制，
          // 别像以前那样「接管了但宿主不给接口 → 什么都不做」。
          applyLocalVolume(target);
        });
        return;
      }
      applyLocalVolume(target);
      return;
    }
    applyLocalVolume(target);
  }

  function applyVolume(v, opts) {
    setVolumeUI(v, opts && opts.fromHost);
    volPendingValue = currentVolume;
    if (volRafPending) return;
    volRafPending = true;
    // 一帧合并一次下发；同时挂 32ms 定时兜底：
    // 后台标签页/被节流的 WebView 里 rAF 可能长时间不触发，只靠它会让
    // volRafPending 永远为真，之后所有音量都发不出去（表现为滑杆拖了没反应）。
    var done = false;
    var run = function () {
      if (done) return;
      done = true;
      flushVolume();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    setTimeout(run, 32);
  }

  function toggleMute() {
    if (currentVolume > 0) { volPrev = currentVolume; applyVolume(0); }
    else { applyVolume(volPrev > 0 ? volPrev : 50); }
  }

  // 触屏展开滑杆后的自动收起（桌面靠 :hover，用不上这个）
  function scheduleVolAutoHide(wrap, ms) {
    if (volIdleTimer) clearTimeout(volIdleTimer);
    volIdleTimer = setTimeout(function () {
      volIdleTimer = null;
      if (volDragging) return;
      setVolOpen(wrap, false);
    }, ms);
  }

  // 展开/收起音量滑杆的统一入口。
  // 除了切 .expanded，还要在 .gp-actions 上打 vol-open：滑杆是绝对定位向左展开的，
  // 物理上会压在「播放模式 / 收藏」两个按钮上（轨道正好横穿它们）。
  // 滑杆透明时看不出来，加了底板就会露出轨道压在图标上，所以展开期间把这两个按钮淡出。
  function setVolOpen(wrap, open) {
    if (!wrap) return;
    if (open) wrap.classList.add('expanded');
    else wrap.classList.remove('expanded');
    var acts = wrap.parentNode;
    if (acts && acts.classList && acts.classList.contains('gp-actions')) {
      if (open) acts.classList.add('vol-open');
      else acts.classList.remove('vol-open');
    }
  }

  var modeMenuAnchor = null;
  function openModeMenu(anchor) {
    if (!modeMenuEl) return;
    modeMenuEl.classList.add('open');
    var r = anchor.getBoundingClientRect();
    var mw = modeMenuEl.offsetWidth || 168;
    var mh = modeMenuEl.offsetHeight || 236;
    var left = Math.max(8, Math.min(r.left + r.width / 2 - mw / 2, window.innerWidth - mw - 8));
    var top = r.top - mh - 8;
    if (top < 8) top = r.bottom + 8;
    modeMenuEl.style.left = Math.round(left) + 'px';
    modeMenuEl.style.top = Math.round(top) + 'px';
    modeMenuAnchor = anchor;
  }

  function closeModeMenu() {
    if (modeMenuEl) modeMenuEl.classList.remove('open');
    modeMenuAnchor = null;
  }

  // 播放模式浮层 / 音量 / 队列按钮交互（播放条与歌词页两处入口一次绑定）
  function ensureBarExtras() {
    if (!modeMenuEl || modeMenuEl.dataset.bound) return;
    modeMenuEl.dataset.bound = '1';
    modeBtns.forEach(function (b) {
      if (!b) return;
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        if (modeMenuEl.classList.contains('open') && modeMenuAnchor === b) closeModeMenu();
        else openModeMenu(b);
      });
    });
    modeMenuEl.addEventListener('click', function (e) {
      var item = e.target && e.target.closest ? e.target.closest('.hp-menu-item') : null;
      if (!item) return;
      applyPlayMode(item.getAttribute('data-mode'));
      closeModeMenu();
    });
    // 触屏（无 hover）上滑杆不再常驻：点一下音量图标先展开，展开后再点才静音。
    // 桌面保持原样 —— 点图标直接静音。
    volBtns.forEach(function (b) {
      if (!b) return;
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        maybeBuildGainChain();   // click 是手势，iOS 只在这个时机允许建 AudioContext
        var wrap = b.closest ? b.closest('.hp-vol') : null;
        if (!volTouchMode || !wrap) { toggleMute(); return; }
        if (!wrap.classList.contains('expanded')) {
          setVolOpen(wrap, true);
          scheduleVolAutoHide(wrap, 3200);
        } else {
          toggleMute();
          scheduleVolAutoHide(wrap, 1600);
        }
      });
    });
    volSliders.forEach(function (s) {
      if (!s) return;
      var wrap = s.closest ? s.closest('.hp-vol') : null;

      function markDragging() {
        volDragging = true;
        setVolOpen(wrap, true);
        maybeBuildGainChain();   // pointerdown 是手势，iOS 建链的唯一安全时机
      }

      // 松手 / 键盘停止调节：解除拖动保护，并把最终值补发一次
      function endDrag() {
        volDragging = false;
        volDragEndAt = Date.now();
        volPendingValue = currentVolume;
        if (!volRafPending) flushVolume();   // 已有 pending 就交给下一帧，不必重复下发
        if (volIdleTimer) clearTimeout(volIdleTimer);
        // 松手后再停留一会儿才收起滑杆，避免在边缘点击时闪一下就消失
        volIdleTimer = setTimeout(function () {
          // 鼠标还停在滑杆上就不要收 —— 交给 mouseleave。
          // 否则滑杆（连同底板）会在指针底下凭空消失。
          if (wrap && wrap.matches && wrap.matches(':hover')) return;
          setVolOpen(wrap, false);
        }, 900);
      }

      // 桌面端展开/收起全部由这两个事件托管（CSS 不再认 :hover）。
      // 两个关键点：
      // 1) 展开由 mouseenter 打 .expanded —— 不再依赖 .hp-vol:hover 的命中循环，
      //    否则指针一擦出那 40x40 的盒子，range 的 pointer-events 立刻变 none，
      //    滑杆在指针下消失，且指针已经在容器外、再也触发不回来（PC 端实测症状）。
      // 2) 收起延时 500ms 而不是立即 —— 从图标走向向左伸出的滑杆要经过容器外的空白，
      //    哪怕只有 1px 的缝隙也会触发 mouseleave。延时期间重新进入就取消收起，
      //    手抖、斜着移过去都不会闪。
      if (wrap && !volTouchMode) {
        wrap.addEventListener('mouseenter', function () {
          if (volHoverTimer) { clearTimeout(volHoverTimer); volHoverTimer = null; }
          setVolOpen(wrap, true);
        });
        wrap.addEventListener('mouseleave', function () {
          if (volHoverTimer) clearTimeout(volHoverTimer);
          volHoverTimer = setTimeout(function () {
            volHoverTimer = null;
            if (volDragging) return;
            setVolOpen(wrap, false);
          }, 500);
        });
      }

      s.addEventListener('pointerdown', function (e) {
        markDragging();
        // 显式指针捕获：按住拖到滑杆外面也继续收 input，不会断在边界上
        try { s.setPointerCapture(e.pointerId); } catch (err) { /* 老内核可能不支持 */ }
      });
      s.addEventListener('input', function () {
        markDragging();
        applyVolume(s.value);
        // 键盘方向键 / 点轨道没有 pointerup，用静默计时兜底
        if (volIdleTimer) clearTimeout(volIdleTimer);
        volIdleTimer = setTimeout(endDrag, 700);
      });
      s.addEventListener('pointerup', endDrag);
      s.addEventListener('pointercancel', endDrag);
      s.addEventListener('change', endDrag);
      // 兜底：指针在滑杆外释放、且 pointer capture 没成功时，pointerup 会丢失。
      // 那样 volDragging 永远是 true，滑杆再也不收起（也会挡住宿主回写音量）。
      window.addEventListener('pointerup', function () {
        if (volDragging) endDrag();
      });
      // 键盘 Tab 聚焦也要看得见滑杆。收起时机仍由 endDrag 的计时器决定，
      // 所以鼠标点完 900ms 后照样会收；不能用 CSS 焦点伪类，见 style.css 那条注释。
      s.addEventListener('focus', function () {
        setVolOpen(wrap, true);
      });
      s.addEventListener('blur', function () {
        volDragging = false;
        if (volIdleTimer) { clearTimeout(volIdleTimer); volIdleTimer = null; }
        setVolOpen(wrap, false);
      });
    });

    // 触屏：点到音量以外的地方就收起滑杆（桌面靠 :hover，不需要）
    if (volTouchMode) {
      document.addEventListener('pointerdown', function (e) {
        var t = e.target;
        if (t && t.closest && t.closest('.hp-vol')) return;
        var open = document.querySelector('.hp-vol.expanded');
        if (open) setVolOpen(open, false);
      }, true);
    }

    // 时间戳 / 加粗进度条只在「真·键盘导航」时点亮（见 style.css 那条注释）。
    // 鼠标点过音量滑杆后焦点会留在播放条内部，:focus-within 会让这两处一直亮着不消失。
    var kbNav = false;
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') kbNav = true;
    }, true);
    document.addEventListener('pointerdown', function () {
      kbNav = false;
      if (player) player.classList.remove('kb-nav');
    }, true);
    if (player) {
      player.addEventListener('focusin', function () {
        if (kbNav) player.classList.add('kb-nav');
      });
      player.addEventListener('focusout', function (e) {
        if (!player.contains(e.relatedTarget)) player.classList.remove('kb-nav');
      });
    }

    var lyHq = document.getElementById('ly-hq-btn');
    if (lyHq) lyHq.addEventListener('click', function () {
      if (hqPanelEl && hqPanelEl.classList.contains('open')) closeHostQueue();
      else openHostQueue();
    });
    document.addEventListener('click', function (e) {
      if (!modeMenuEl.classList.contains('open')) return;
      var t = e.target;
      if (t && t.closest && (t.closest('#gp-mode-menu') || t.closest('#gp-hp-mode')
        || t.closest('#gpm-mode') || t.closest('#ly-mode'))) return;
      closeModeMenu();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModeMenu(); });
    setPlayModeIcon(currentPlayMode);
    setVolumeUI(currentVolume);
  }

  function highlightRow(idx) {
    var prev = document.querySelector('.row-playing');
    if (prev) prev.classList.remove('row-playing');
    var row = document.getElementById('song-row-' + idx);
    if (row) row.classList.add('row-playing');
  }

  function parseLrc(text) {
    if (!text) return [];
    var lines = [];
    var lineRe = /\[(\d{1,3}):(\d{2})(?:\.(\d{2,3}))?\](.*)/g;
    var m;
    while ((m = lineRe.exec(text)) !== null) {
      var sec = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + (parseInt(m[3] || '0', 10) / 1000);
      lines.push({ time: sec, text: m[4].trim() });
    }
    lines.sort(function (a, b) { return a.time - b.time; });
    return lines;
  }

  // 解析歌词文本：带时间轴按 LRC 处理，否则按行拆成纯文本歌词
  function parseLyricText(text) {
    var lines = parseLrc(text || '');
    if (lines.length) {
      lrcSynced = true;
      return lines;
    }
    lrcSynced = false;
    return String(text || '').replace(/\r/g, '').split('\n')
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return !!s; })
      .map(function (s) { return { time: -1, text: s }; });
  }

  // 写入歌词：刷新歌词页
  function applyLyric(lines, source) {
    lrcLines = lines || [];
    lyricSource = lrcLines.length ? (source || '') : '';
    renderLyricLines();
  }

  // 音源歌词（由 MusicFree 插件提供，带时间轴）
  function fetchLyric(item, tk) {
    applyLyric([], '');
    if (!item || !item.platform || !item.id) return;
    ajax('POST', '/lyric', { musicItem: item }, function (err, data) {
      if (tk !== undefined && tk !== lyricToken) return;
      if (err || !data || (!data.rawLrc && !data.translation)) return;
      applyLyric(parseLyricText(data.rawLrc || ''), '音源歌词');
      updateLyric();
    });
  }

  // 宿主歌曲歌词：宿主 state 只给歌词地址，且直链需要鉴权，
  // 沿用页面其它宿主接口的做法把 access_token 拼进查询串（同源请求）
  function hostLyricUrl(song) {
    if (!song) return '';
    var url = song.lyric_url || song.lyricUrl || '';
    if (!url && song.id) url = '/api/v1/songs/' + song.id + '/lyric';
    if (!url) return '';
    if (/^(https?:)?\/\//.test(url)) return url;
    return songloftApiUrl(url);
  }

  function fetchHostLyric(song, tk) {
    var url = hostLyricUrl(song);
    if (!url) return;
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.setRequestHeader('Accept', 'application/json, text/plain, */*');
    xhr.onload = function () {
      if (tk !== undefined && tk !== lyricToken) return;
      // 已有歌词时不覆盖：音源同步歌词优先于宿主歌词
      if (lrcLines.length) return;
      if (xhr.status < 200 || xhr.status >= 300) {
        console.warn('[lyric] host lyric ' + xhr.status + ' ' + url);
        return;
      }
      var text = xhr.responseText || '';
      var trimmed = text.replace(/^\uFEFF/, '').trim();
      // 宿主可能返回 JSON 包装，也可能直接返回 LRC 文本
      if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
        try {
          var obj = JSON.parse(trimmed);
          text = obj.lyric || obj.rawLrc || obj.lrc || obj.content
            || (obj.data && (obj.data.lyric || obj.data.rawLrc || obj.data.lrc)) || '';
        } catch (e) { /* JSON 解析失败则按原文处理 */ }
      }
      if (!text) {
        console.warn('[lyric] host lyric empty ' + url);
        return;
      }
      applyLyric(parseLyricText(text), '宿主歌词');
      updateLyric();
    };
    xhr.onerror = function () { console.warn('[lyric] host lyric request error ' + url); };
    xhr.send();
  }

  function updateLyric(timeOverride) {
    var t = typeof timeOverride === 'number' ? timeOverride : gpAudio.currentTime;
    // 歌词页逐行高亮与进度同步（页面未打开时内部直接返回）
    applyLyricHighlight(t);
    syncLyricPageProgress();
  }

  // --- 当前播放状态读取（宿主接管与内置播放统一入口） ---
  function currentPlayTime() {
    if (takeoverActive) return (lastHostState && lastHostState.current_time) || 0;
    return gpAudio.currentTime || 0;
  }

  function currentDuration() {
    if (takeoverActive) return (lastHostState && lastHostState.duration) || 0;
    return gpAudio.duration || 0;
  }

  function currentPlaying() {
    if (takeoverActive) return !!(lastHostState && lastHostState.is_playing);
    return !gpAudio.paused;
  }

  // 播放/暂停与跳转（播放条与歌词页共用，按模式分流）
  function togglePlayback() {
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player) Promise.resolve(sp.player.togglePlay()).catch(function () {});
      return;
    }
    if (gpAudio.paused) {
      var p = gpAudio.play();
      if (p && p.catch) p.catch(function () { /* 自动播放被拦截时保持静默 */ });
    } else {
      gpAudio.pause();
    }
  }

  function seekToPlayback(sec) {
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player) Promise.resolve(sp.player.seek(Number(sec) || 0)).catch(function () {});
      return;
    }
    try { gpAudio.currentTime = Number(sec) || 0; } catch (e) { /* 元数据未就绪时忽略 */ }
  }

  // 上一首/下一首（播放条与歌词页共用）：接管态交给宿主播放器，内置态在搜索结果内循环
  function playPrev() {
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player && sp.player.prev) Promise.resolve(sp.player.prev()).catch(function () {});
      return;
    }
    playRelative(-1);
  }

  function playNext() {
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player && sp.player.next) Promise.resolve(sp.player.next()).catch(function () {});
      return;
    }
    playRelative(1);
  }

  function playRelative(step) {
    if (!lastResults.length) return;
    var base = currentIdx < 0 ? 0 : currentIdx;
    var idx = (base + step + lastResults.length) % lastResults.length;
    if (typeof window.playSong === 'function') window.playSong(idx);
  }

  // --- 歌词页 ---
  function renderLyricLines() {
    if (!lyLinesEl) return;
    lyricActive = -1;
    if (!lrcLines.length) {
      lyLinesEl.innerHTML = '<div class="ly-empty">暂无歌词</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < lrcLines.length; i++) {
      html += '<div class="ly-line" data-ly-i="' + i + '">'
        + (lrcLines[i].text ? escapeHtml(lrcLines[i].text) : '♪') + '</div>';
    }
    lyLinesEl.innerHTML = html;
    lyLinesEl.scrollTop = 0;
  }

  // 当前行高亮并居中滚动；纯文本歌词（无时间轴）不高亮
  function applyLyricHighlight(t, force) {
    if (!lyricPageOpen || !lyLinesEl || !lrcLines.length) return;
    var idx = -1;
    if (lrcSynced) {
      for (var i = lrcLines.length - 1; i >= 0; i--) {
        if (lrcLines[i].time >= 0 && t >= lrcLines[i].time) { idx = i; break; }
      }
    }
    if (idx === lyricActive && !force) return;
    lyricActive = idx;
    var nodes = lyLinesEl.querySelectorAll('.ly-line');
    for (var j = 0; j < nodes.length; j++) {
      if (j === idx) nodes[j].classList.add('active');
      else nodes[j].classList.remove('active');
    }
    if (idx >= 0 && nodes[idx]) {
      // 用实际矩形滚动，避免 offsetTop 参照 `.ly-inner` 造成的偏移
      var nr = nodes[idx].getBoundingClientRect();
      var lr = lyLinesEl.getBoundingClientRect();
      lyLinesEl.scrollTop += (nr.top + nr.height / 2) - (lr.top + lr.height / 2);
    }
  }

  function syncLyricPageProgress() {
    if (!lyricPageOpen) return;
    var dur = currentDuration();
    lyDurEl.textContent = fmtTime(dur);
    lySeekEl.max = Math.max(0, Math.floor(dur));
    if (!seekingLyric) {
      var t = currentPlayTime();
      lySeekEl.value = Math.floor(t);
      lyCurEl.textContent = fmtTime(t);
    }
    setPlayIcon(lyPlayEl, currentPlaying());
    if (lySrcEl) lySrcEl.textContent = lyricSource || '';
  }

  function updateLyricPageMeta() {
    if (!lyPageEl) return;
    lyTitleEl.textContent = gpTitle.textContent || '未播放';
    lyArtistEl.textContent = gpArtist.textContent || '';
    var cover = gpCover.getAttribute('src') || '';
    if (cover) {
      lyCoverEl.setAttribute('src', cover);
      lyCoverEl.removeAttribute('data-empty');
      lyBgEl.style.backgroundImage = 'url("' + cover.replace(/"/g, '%22') + '")';
    } else {
      lyCoverEl.removeAttribute('src');
      lyCoverEl.setAttribute('data-empty', '1');
      lyBgEl.style.backgroundImage = '';
    }
  }

  function openLyricPage() {
    lyricPageOpen = true;
    lyPageEl.classList.add('open');
    updateLyricPageMeta();
    renderLyricLines();
    syncLyricPageProgress();
    applyLyricHighlight(currentPlayTime(), true);
  }

  function closeLyricPage() {
    lyricPageOpen = false;
    lyPageEl.classList.remove('open');
  }

  function ensureLyricPageControls() {
    if (!lyPageEl || lyPageEl.dataset.bound) return;
    lyPageEl.dataset.bound = '1';
    gpCover.title = '打开歌词页';
    gpCover.addEventListener('click', openLyricPage);
    lyCloseEl.addEventListener('click', closeLyricPage);
    lyPlayEl.addEventListener('click', togglePlayback);
    if (lyPrevEl) lyPrevEl.addEventListener('click', playPrev);
    if (lyNextEl) lyNextEl.addEventListener('click', playNext);
    lySeekEl.addEventListener('input', function () {
      seekingLyric = true;
      lyCurEl.textContent = fmtTime(lySeekEl.value);
    });
    lySeekEl.addEventListener('change', function () {
      seekToPlayback(lySeekEl.value);
      setTimeout(function () { seekingLyric = false; }, 400);
    });
    // 点击某句歌词跳到对应时间点（纯文本歌词无时间轴，忽略）
    lyLinesEl.addEventListener('click', function (e) {
      var row = e.target && e.target.closest ? e.target.closest('[data-ly-i]') : null;
      if (!row) return;
      var line = lrcLines[Number(row.getAttribute('data-ly-i'))];
      if (line && line.time >= 0) seekToPlayback(line.time);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && lyricPageOpen) closeLyricPage();
    });
  }

  // 内置 <audio> 播放（未开启接管或接管失败时的回退路径）
  function playWithAudio(item, quality) {
    ajax('POST', '/source', { musicItem: item, quality: quality }, function (err, data) {
      if (err || !data || !data.url) {
        console.warn('[player] source resolve failed:', (data && data.error) || err);
        return;
      }
      gpAudio.src = data.url;
      // iOS：context 被系统挂起过（切后台/锁屏）就补一次 resume，否则接手过的音频没声
      if (volCtx && volCtx.state === 'suspended' && volCtx.resume) {
        try { volCtx.resume(); } catch (e) { /* ignore */ }
      }
      var p = gpAudio.play();
      if (p && p.catch) {
        p.catch(function () { /* 自动播放被拦截时保持静默 */ });
      }
    });
  }

  // 把歌曲插到「当前播放的下一首」并立即播放；队列为空时退回整队替换
  function enqueueNextAndPlay(sp, songId) {
    return Promise.resolve(sp.player.getState()).then(function (st) {
      var q = (st && st.queue) || [];
      if (!q.length) return Promise.resolve(sp.player.setQueue([songId], { startIndex: 0 }));
      // 已在队列中：直接切过去，避免重复堆积
      for (var i = 0; i < q.length; i++) {
        if (q[i] && q[i].id === songId) return Promise.resolve(sp.player.play(songId));
      }
      var cur = (st && typeof st.current_index === 'number' && st.current_index >= 0) ? st.current_index : q.length - 1;
      return Promise.resolve(sp.player.insertToQueue(cur + 1, songId)).then(function () {
        return sp.player.play(songId);
      });
    }, function () {
      return sp.player.setQueue([songId], { startIndex: 0 });
    });
  }

  // 宿主播放器接管：入库拿 songId 后调用宿主 player 播放
  // 返回 true 表示已发起接管流程；宿主桥不可用时返回 false，由调用方回退内置播放
  function tryHostTakeover(item, quality, cb) {
    var sp = window.SongloftPlugin;
    if (!sp || !sp.host || !sp.player) return false;
    ajax('POST', '/api/host-takeover/play', { musicItem: item, quality: quality }, function (err, data) {
      if (err || !data || !data.songId) { cb(false); return; }
      var avail;
      try {
        avail = sp.host.isAvailable ? sp.host.isAvailable() : Promise.resolve(true);
      } catch (e) { cb(false); return; }
      Promise.resolve(avail).then(function (ok) {
        if (!ok) { cb(false); return; }
        return enqueueNextAndPlay(sp, data.songId).then(function () {
          if (data.coverUrl) hostCoverMap[String(data.songId)] = data.coverUrl;
          cb(true, data);
        }, function () { cb(false); });
      }, function () { cb(false); });
    });
    return true;
  }

  // --- 宿主接管模式：页面播放器条由宿主状态驱动（保持原有布局样式） ---
  var hpPlayBtn = document.getElementById('gp-hp-play');
  var hpCur = document.getElementById('gp-hp-cur');
  var hpDur = document.getElementById('gp-hp-dur');
  var hpSeek = document.getElementById('gp-hp-seek');
  var hostStateOff = null;
  var hostPollTimer = null;
  var takeoverActive = false;
  var takeoverSongId = null;
  var seekingHost = false;
  var seekingLocal = false;
  var hqBtn = document.getElementById('gp-hq-btn');
  var hqPanelEl = document.getElementById('gp-hostqueue');
  var hqListEl = document.getElementById('gp-hq-list');
  var hqCountEl = document.getElementById('gp-hq-count');
  var hqCloseEl = document.getElementById('gp-hq-close');
  var hostQueue = [];
  var hostQueueCur = -1;
  var hostQueuePlaying = false;
  var hostQueueSig = '';
  // 宿主 songId → 插件入库时的原始封面地址（宿主 state 里的封面是认证接口，img 取不到）
  var hostCoverMap = {};
  var hostCoversLoading = false;
  var lastHostState = null;

  function fmtTime(s) {
    s = Math.max(0, Math.floor(s || 0));
    var m = Math.floor(s / 60), r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  // 顶部细进度条已播放比例（range 轨道用 CSS 变量 --p 画渐变填充，不额外加 DOM）
  function setHpProgress(t, dur) {
    var pct = dur > 0 ? Math.max(0, Math.min(100, (Number(t) || 0) / dur * 100)) : 0;
    var p = pct.toFixed(2) + '%';
    hpSeek.style.setProperty('--p', p);
    // 窄屏把进度画成播放条顶沿细线，需要把比例同步到容器上
    if (player) player.style.setProperty('--p', p);
  }

  // 取封面地址：宿主回传的 cover_url 指向曲库认证接口（/api/v1/songs/{id}/cover），
  // <img> 带不上 Authorization 头，直接请求必然 401（"缺少认证信息"）。
  // 优先用插件入库时记录的原始封面（公开地址），否则沿用页面其它宿主接口的做法，
  // 把 localStorage 里的 access_token 拼进查询串，让同一 origin 的图片请求带上鉴权。
  function hostCoverFor(song) {
    if (!song) return '';
    var mapped = hostCoverMap[String(song.id)];
    if (mapped) return mapped;
    var url = song.cover_url || '';
    if (!url || /^(https?:)?\/\//.test(url)) return url;
    return songloftApiUrl(url);
  }

  // 拉取插件侧封面兜底表；失败静默降级（没有兜底时回落宿主地址）
  function loadHostCovers() {
    if (hostCoversLoading) return;
    hostCoversLoading = true;
    ajax('GET', '/api/host-takeover/covers', null, function (err, data) {
      hostCoversLoading = false;
      if (err || !data || typeof data !== 'object') {
        console.warn('[host-takeover] load covers failed', err);
        return;
      }
      hostCoverMap = data;
      hostQueueSig = ''; // 强制重渲染，让已有队列行用上兜底封面
      renderHostQueue();
      if (lastHostState && lastHostState.current_song) {
        var c = hostCoverFor(lastHostState.current_song);
        if (c) { setBarCover(c); updateLyricPageMeta(); }
      }
    });
  }

  function setTakeoverUI(on) {
    // 播放条控制常显（接管/内置播放共用一套样式），原生 audio 仅作引擎不显示
    // 播放列表按钮仅在接管态有意义（列表来自宿主播放队列）
    if (hqBtn) hqBtn.style.display = on ? '' : 'none';
    var lyHq = document.getElementById('ly-hq-btn');
    if (lyHq) lyHq.style.display = on ? '' : 'none';
    if (!on) {
      syncLocalBarFromAudio();
      hideHostQueue();
    }
  }

  // 内置播放模式下，用 <audio> 的实际状态驱动控制条（接管模式下由宿主状态驱动）
  function syncLocalBarFromAudio() {
    if (takeoverActive) return;
    var dur = gpAudio.duration || 0;
    if (hpDur) hpDur.textContent = fmtTime(dur);
    hpSeek.max = Math.max(0, Math.floor(dur));
    if (!seekingLocal) {
      var t = gpAudio.currentTime || 0;
      hpSeek.value = Math.floor(t);
      if (hpCur) hpCur.textContent = fmtTime(t);
    }
    setHpProgress(hpSeek.value, dur);
    setPlayIcon(hpPlayBtn, !gpAudio.paused);
    syncLyricPageProgress();
  }
  function bindAudioEvents(el) {
    el.addEventListener('timeupdate', syncLocalBarFromAudio);
    el.addEventListener('loadedmetadata', syncLocalBarFromAudio);
    el.addEventListener('durationchange', syncLocalBarFromAudio);
    el.addEventListener('play', syncLocalBarFromAudio);
    el.addEventListener('pause', syncLocalBarFromAudio);
  }
  bindAudioEvents(gpAudio);

  // 被 AudioContext 接管的 <audio> 回不到默认输出，只能换一个新元素。
  // 仅在音量链路被判定失效（CORS 静音）时调用，尽量保留播放位置与状态。
  function rebuildAudioElement() {
    var old = gpAudio;
    var src = old.currentSrc || old.src || '';
    var pos = old.currentTime || 0;
    var wasPlaying = !old.paused;
    var nu = document.createElement('audio');
    nu.id = old.id;
    if (old.hasAttribute('controls')) nu.setAttribute('controls', '');
    if (old.preload) nu.preload = old.preload;
    nu.style.cssText = old.style.cssText || '';
    if (old.parentNode) old.parentNode.replaceChild(nu, old);
    bindAudioEvents(nu);
    gpAudio = nu;
    if (!src) return;
    nu.addEventListener('loadedmetadata', function once() {
      nu.removeEventListener('loadedmetadata', once);
      try { nu.currentTime = pos; } catch (e) { /* ignore */ }
      if (wasPlaying) {
        var p = nu.play();
        if (p && p.catch) p.catch(function () { /* ignore */ });
      }
    });
    nu.src = src;
    try { nu.load(); } catch (e) { /* ignore */ }
  }

  function applyHostState(s) {
    if (!takeoverActive || !s) return;
    lastHostState = s;
    // 同步宿主音量与播放模式（歌词页/播放条的图标与滑块）
    if (typeof s.volume === 'number') setVolumeUI(s.volume, true);
    if (s.play_mode) setPlayModeIcon(s.play_mode);
    var cs = s.current_song;
    if (cs && takeoverSongId !== cs.id) {
      // 用户在宿主侧切了歌：同步展示信息并重新取歌词
      takeoverSongId = cs.id;
      gpTitle.textContent = cs.title || '未知';
      gpArtist.textContent = cs.artist || '';
      setBarCover(hostCoverFor(cs));
      applyLyric([], '');
      updateLyricPageMeta();
      // 插件发起的歌曲已有音源歌词（会覆盖此处的宿主歌词）；宿主自有歌曲则从宿主取
      fetchHostLyric(cs, newLyricToken());
    }
    var dur = s.duration || (cs && cs.duration) || 0;
    if (hpDur) hpDur.textContent = fmtTime(dur);
    hpSeek.max = Math.max(0, Math.floor(dur));
    if (!seekingHost) {
      hpSeek.value = Math.floor(s.current_time || 0);
      if (hpCur) hpCur.textContent = fmtTime(s.current_time || 0);
    }
    setHpProgress(hpSeek.value, dur);
    setPlayIcon(hpPlayBtn, !!s.is_playing);
    updateLyric(s.current_time || 0);
    // 队列仅在内容/当前曲目/播放态变化时重建，避免每秒轮询重绘
    var q = s.queue || [];
    var sig = q.length + '|' + s.current_index + '|' + (cs ? cs.id : '') + '|' + (s.is_playing ? 1 : 0);
    if (sig !== hostQueueSig) {
      hostQueueSig = sig;
      hostQueue = q;
      hostQueueCur = typeof s.current_index === 'number' ? s.current_index : -1;
      hostQueuePlaying = !!s.is_playing;
      renderHostQueue();
    }
  }

  function stopHostSyncTimers() {
    if (hostStateOff) { try { hostStateOff(); } catch (e) { /* ignore */ } hostStateOff = null; }
    if (hostPollTimer) { clearInterval(hostPollTimer); hostPollTimer = null; }
  }

  function deactivateHostSync() {
    takeoverActive = false;
    stopHostSyncTimers();
    setTakeoverUI(false);
  }

  // 面板开合统一走 .open 类：若改用内联 display，会覆盖样式表里的 flex 布局，
  // 列表将失去可滚动高度（内容被裁掉且滚不动）
  function openHostQueue() {
    if (!hqPanelEl) return;
    hqPanelEl.classList.add('open');
    if (hqBtn) hqBtn.classList.add('active');
    loadHostCovers();
    renderHostQueue();
    var sp = window.SongloftPlugin;
    if (sp && sp.player) Promise.resolve(sp.player.getState()).then(applyHostState).catch(function () {});
  }

  function closeHostQueue() {
    if (hqPanelEl) hqPanelEl.classList.remove('open');
    if (hqBtn) hqBtn.classList.remove('active');
  }

  function ensureHostSyncControls() {
    if (hpPlayBtn.dataset.bound) return;
    hpPlayBtn.dataset.bound = '1';
    hpPlayBtn.addEventListener('click', togglePlayback);
    hpSeek.addEventListener('input', function () {
      if (takeoverActive) seekingHost = true; else seekingLocal = true;
      if (hpCur) hpCur.textContent = fmtTime(hpSeek.value);
      setHpProgress(hpSeek.value, currentDuration());
    });
    hpSeek.addEventListener('change', function () {
      seekToPlayback(hpSeek.value);
      setTimeout(function () { seekingHost = false; seekingLocal = false; }, 400);
    });
    var hpPrevBtn = document.getElementById('gp-hp-prev');
    var hpNextBtn = document.getElementById('gp-hp-next');
    if (hpPrevBtn) hpPrevBtn.addEventListener('click', playPrev);
    if (hpNextBtn) hpNextBtn.addEventListener('click', playNext);
    var lyOpenBtn = document.getElementById('ly-open-btn');
    if (lyOpenBtn) lyOpenBtn.addEventListener('click', openLyricPage);

    // 收藏：把当前播放的歌曲导入宿主音乐库（宿主接管播放时没有可导入的条目）
    var likeBtn = document.getElementById('gp-hp-like');
    if (likeBtn) {
      likeBtn.addEventListener('click', function () {
        if (!currentPlayItem) {
          showToast('宿主接管播放时无需收藏', true);
          return;
        }
        if (likeBtn.dataset.busy === '1' || likeBtn.classList.contains('active')) return;
        likeBtn.dataset.busy = '1';
        doImport(currentPlayItem, null, null, function (err) {
          likeBtn.dataset.busy = '0';
          if (err) { showToast('收藏失败：' + (err.message || '未知错误'), true); return; }
          likeBtn.classList.add('active');
          likeBtn.querySelector('.material-symbols-outlined').textContent = 'favorite';
          likeBtn.title = '已收藏到音乐库';
          showToast('已收藏到音乐库');
        });
      });
    }
    if (hqBtn && hqPanelEl) {
      hqBtn.addEventListener('click', function () {
        if (hqPanelEl.classList.contains('open')) closeHostQueue();
        else openHostQueue();
      });
    }
    if (hqCloseEl) hqCloseEl.addEventListener('click', closeHostQueue);
    // 点击面板与 ☰ 按钮以外的区域，或按 ESC，收起面板
    document.addEventListener('click', function (e) {
      if (!hqPanelEl || !hqPanelEl.classList.contains('open')) return;
      var t = e.target;
      if (t && t.closest && (t.closest('#gp-hostqueue') || t.closest('#gp-hq-btn') || t.closest('#ly-hq-btn'))) return;
      closeHostQueue();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeHostQueue();
    });
    if (hqListEl) {
      hqListEl.addEventListener('click', function (e) {
        var t = e.target;
        var del = t && t.closest ? t.closest('[data-hq-del]') : null;
        if (del) {
          e.stopPropagation();
          var sp0 = window.SongloftPlugin;
          var di = Number(del.getAttribute('data-hq-del'));
          // 移除后下标整体位移，必须重新拉取宿主状态再渲染
          if (sp0 && sp0.player) {
            Promise.resolve(sp0.player.removeFromQueue(di)).then(function () {
              return Promise.resolve(sp0.player.getState()).then(applyHostState);
            }).catch(function () {});
          }
          return;
        }
        var row = t && t.closest ? t.closest('[data-hq-i]') : null;
        if (!row) return;
        var it = hostQueue[Number(row.getAttribute('data-hq-i'))];
        if (!it) return;
        var sp = window.SongloftPlugin;
        if (sp && sp.player) Promise.resolve(sp.player.play(it.id)).catch(function () {});
      });
    }
  }

  function renderHostQueue() {
    if (!hqListEl) return;
    if (hqCountEl) hqCountEl.textContent = hostQueue.length ? hostQueue.length + ' 首' : '';
    if (!hostQueue.length) {
      hqListEl.innerHTML = '<div class="hq-empty">播放列表为空</div>';
      return;
    }
    var html = '';
    hostQueue.forEach(function (it, i) {
      var cur = i === hostQueueCur;
      // 加载失败只隐藏图片（保留元素），露出底层 ♪ 占位；下次重渲染会自动重试
      var coverSrc = hostCoverFor(it);
      var cover = coverSrc
        ? '<img src="' + escapeHtml(coverSrc) + '" alt="" onerror="this.style.display=\'none\'" />'
        : '';
      html += '<div class="hq-item' + (cur ? ' current' : '') + (cur && hostQueuePlaying ? ' playing' : '') + '" data-hq-i="' + i + '">'
        + '<div class="hq-cover">' + cover + '<span>♪</span>'
        + '<span class="hq-eq"><i></i><i></i><i></i></span></div>'
        + '<div class="hq-meta">'
        + '<div class="hq-title">' + escapeHtml(it.title || '未知') + '</div>'
        + '<div class="hq-artist">' + escapeHtml(it.artist || '未知歌手') + '</div>'
        + '</div>'
        + '<span class="hq-dur">' + (it.duration ? fmtTime(it.duration) : '') + '</span>'
        + '<button class="hq-del" data-hq-del="' + i + '" title="从列表移除">✕</button>'
        + '</div>';
    });
    hqListEl.innerHTML = html;
  }

  function hideHostQueue() {
    closeHostQueue();
    hostQueue = [];
    hostQueueCur = -1;
    hostQueuePlaying = false;
    hostQueueSig = '';
  }

  function activateHostSync(songId) {
    var sp = window.SongloftPlugin;
    if (!sp || !sp.player) return;
    takeoverActive = true;
    takeoverSongId = songId;
    ensureHostSyncControls();
    setTakeoverUI(true);
    loadHostCovers();
    stopHostSyncTimers();
    try { hostStateOff = sp.player.onStateChange(applyHostState); } catch (e) { hostStateOff = null; }
    // 兜底轮询：防止 onStateChange 在部分客户端版本上不推送进度
    hostPollTimer = setInterval(function () {
      if (!takeoverActive) return;
      Promise.resolve(sp.player.getState()).then(applyHostState).catch(function () {});
    }, 1000);
    Promise.resolve(sp.player.getState()).then(applyHostState).catch(function () {});
  }

  // 打开插件页/进入设置页时，若宿主正在播放则自动进入接管态并同步播放状态
  function syncHostStateOnLoad() {
    if (!hostTakeover || takeoverActive) return;
    if (!gpAudio.paused) return; // 本页内置播放器正在播放时不抢占
    var sp = window.SongloftPlugin;
    if (!sp || !sp.host || !sp.player) return;
    var avail;
    try { avail = sp.host.isAvailable ? sp.host.isAvailable() : true; } catch (e) { return; }
    Promise.resolve(avail).then(function (ok) {
      if (!ok) return;
      return Promise.resolve(sp.player.getState()).then(function (s) {
        if (takeoverActive || !s || !s.current_song) return;
        player.classList.add('active');
        // 传 null：首次状态回调会自行填充曲目信息并清空歌词
        activateHostSync(null);
      });
    }).catch(function () { /* 宿主桥不可用或读取失败：保持内置播放器 */ });
  }

  // 当前播放条目（本地播放时才有；宿主接管播放时为空），供播放条「收藏」使用
  var currentPlayItem = null;

  function resolveAndPlay(item, quality) {
    currentPlayItem = item || null;
    player.classList.add('active');
    gpTitle.textContent = item.title || '未知';
    gpArtist.textContent = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
    setBarCover(item.artwork || '');
    updateLyricPageMeta();
    fetchLyric(item, newLyricToken());

    if (hostTakeover && window.SongloftPlugin) {
      var attempted = tryHostTakeover(item, quality, function (ok, data) {
        if (ok) {
          try { gpAudio.pause(); } catch (e) { /* ignore */ }
          activateHostSync(data.songId);
        } else {
          deactivateHostSync();
          playWithAudio(item, quality);
        }
      });
      if (attempted) return;
    }
    playWithAudio(item, quality);
  }

  gpAudio.addEventListener('timeupdate', updateLyric);
  // 控制条常显：无论是否接管，都要在启动时绑定一次控制条交互并进入内置播放态
  ensureHostSyncControls();
  setTakeoverUI(false);
  ensureLyricPageControls();
  ensureBarExtras();

  window.playSong = function (idx) {
    var item = lastResults[idx];
    if (!item) return;
    currentIdx = idx;
    highlightRow(idx);
    resolveAndPlay(item, defaultQuality);
  };

  gpAudio.addEventListener('error', function () {
    if (gpAudio.src) console.warn('[player] audio element error');
  });

  // --- 排行榜 ---
  var rankListEl = document.getElementById('rank-list');
  var rankTabsEl = document.getElementById('rank-tabs');
  var rankDetailEl = document.getElementById('rank-detail');
  var rankDetailTitle = document.getElementById('rank-detail-title');
  var rankDetailSongs = document.getElementById('rank-detail-songs');
  var allRankGroups = [];
  var currentRankPlatform = '';

  function renderRankGroups(platform) {
    var filtered = platform ? allRankGroups.filter(function (g) { return g.platform === platform; }) : allRankGroups;
    if (filtered.length === 0) {
      rankListEl.innerHTML = '<div class="empty-state">该平台暂无榜单</div>';
      return;
    }
    var html = '';
    filtered.forEach(function (group) {
      if (group.title) {
        html += '<div class="rank-group-title">' + escapeHtml(group.title) + '</div>';
      }
      html += '<div class="rank-grid">';
      (group.items || []).forEach(function (item) {
        var safeName = escapeHtml(item.title || '未知');
        var safeDesc = escapeHtml(item.description || '');
        var cover = item.coverImg || '';
        var dataAttrs = 'data-platform="' + escapeHtml(item.platform || '') + '"' +
          ' data-id="' + escapeHtml(item.id || '') + '"' +
          ' data-title="' + safeName + '"';
        var extraKeys = [];
        for (var k in item) {
          if (['id', 'title', 'description', 'coverImg', 'platform'].indexOf(k) === -1) {
            extraKeys.push(k + '=' + encodeURIComponent(String(item[k])));
          }
        }
        dataAttrs += ' data-extra="' + escapeHtml(extraKeys.join('&')) + '"';
        html += '<div class="rank-card" onclick="openTopList(this)" ' + dataAttrs + '>' +
          '<img class="rank-card-cover" src="' + (cover || '') + '" alt="' + safeName + '" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
          '<div class="rank-card-cover rank-card-cover-fallback" style="display:' + (cover ? 'none' : 'flex') + '"><span class="material-symbols-outlined">leaderboard</span></div>' +
          '<div class="rank-card-body"><h3>' + safeName + '</h3><p>' + safeDesc + '</p></div></div>';
      });
      html += '</div>';
    });
    rankListEl.innerHTML = html;
  }

  function loadRankLists() {
    rankDetailEl.style.display = 'none';
    rankListEl.style.display = '';
    rankListEl.innerHTML = '<div class="empty-state">加载中...</div>';
    rankTabsEl.innerHTML = '';
    ajax('GET', '/top-lists', null, function (err, data) {
      if (err || !data) {
        rankListEl.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      allRankGroups = data.groups || [];
      if (allRankGroups.length === 0) {
        rankListEl.innerHTML = '<div class="empty-state">暂无榜单，请确认已安装支持榜单的插件</div>';
        return;
      }
      var platforms = [];
      var seen = {};
      allRankGroups.forEach(function (g) {
        if (!seen[g.platform]) {
          seen[g.platform] = true;
          platforms.push(g.platform);
        }
      });
      // 保留上次选中的平台，避免重进页面/打开详情时回落到第一个
      var activeRank = platforms.indexOf(currentRankPlatform) !== -1 ? currentRankPlatform : platforms[0];
      var tabsHtml = '';
      platforms.forEach(function (p) {
        tabsHtml += '<span class="rank-tab' + (p === activeRank ? ' active' : '') + '" data-rank-platform="' + escapeHtml(p) + '">' + escapeHtml(p) + '</span>';
      });
      rankTabsEl.innerHTML = tabsHtml;
      Array.from(rankTabsEl.children).forEach(function (tab) {
        tab.addEventListener('click', function () {
          var prev = rankTabsEl.querySelector('.active');
          if (prev) prev.classList.remove('active');
          tab.classList.add('active');
          currentRankPlatform = tab.getAttribute('data-rank-platform');
          renderRankGroups(currentRankPlatform);
        });
      });
      currentRankPlatform = activeRank;
      renderRankGroups(currentRankPlatform);
    });
  }

  var _rankCtx = { platform: '', id: '', extraStr: '', page: 1, isEnd: false, loading: false };

  window.openTopList = function (el) {
    _rankCtx.platform = el.getAttribute('data-platform');
    _rankCtx.id = el.getAttribute('data-id');
    _rankCtx.extraStr = el.getAttribute('data-extra') || '';
    _rankCtx.page = 1;
    _rankCtx.isEnd = false;
    _rankCtx.loading = false;

    var title = el.getAttribute('data-title');

    rankListEl.style.display = 'none';
    rankDetailEl.style.display = '';
    rankDetailTitle.textContent = title || '榜单详情';
    var oldBatchBtn = document.getElementById('rank-batch-import-btn');
    if (!oldBatchBtn) {
      var hdr = document.querySelector('.rank-detail-header');
      if (hdr) {
        var bBtn = document.createElement('button');
        bBtn.className = 'btn btn-small btn-import';
        bBtn.id = 'rank-batch-import-btn';
        bBtn.textContent = '批量导入';
        bBtn.onclick = batchImportRankSongs;
        bBtn.style.cssText = 'display:none;margin-left:auto';
        hdr.appendChild(bBtn);
      }
    } else {
      oldBatchBtn.style.display = 'none';
    }

    rankDetailSongs.innerHTML = '<div class="empty-state">加载中...</div>';
    window._rankSongs = [];
    _loadRankPage(true);
  };

  function _loadRankPage(reset) {
    if (_rankCtx.loading) return;
    if (!reset && _rankCtx.isEnd) return;
    _rankCtx.loading = true;

    if (reset) {
      rankDetailSongs.innerHTML = '<div class="empty-state">加载中...</div>';
      window._rankSongs = [];
      _rankCtx.page = 1;
    } else {
      var loader = document.getElementById('rank-load-more');
      if (loader) loader.textContent = '加载中...';
    }

    var params = 'platform=' + encodeURIComponent(_rankCtx.platform) + '&id=' + encodeURIComponent(_rankCtx.id) + '&page=' + _rankCtx.page + '&pageSize=50';
    if (_rankCtx.extraStr) params += '&' + _rankCtx.extraStr;

    ajax('GET', '/top-list-detail?' + params, null, function (err, data) {
      _rankCtx.loading = false;
      if (err || !data) {
        if (reset) rankDetailSongs.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      var songs = data.songs || [];
      var isEnd = data.isEnd !== false;
      if (songs.length === 0 && reset) {
        rankDetailSongs.innerHTML = '<div class="empty-state">该榜单暂无歌曲</div>';
        return;
      }
      if (songs.length === 0) { _rankCtx.isEnd = true; return; }
      _rankCtx.isEnd = isEnd;
      _rankCtx.page++;

      var allSongs = reset ? [] : window._rankSongs;
      var startIdx = allSongs.length;
      var html = '';
      if (reset) {
        html = '<div class="table-wrap"><table class="data-table songs rank-song-table"><thead><tr>' +
          '<th style="width:36px"><input type="checkbox" id="rank-select-all" onchange="toggleAllRankSongs(this.checked)" /></th>' +
          '<th class="col-cover"></th><th>歌曲名</th><th class="col-artist">艺术家</th><th class="col-platform">来源</th><th></th></tr></thead><tbody>';
      }
      songs.forEach(function (item, i) {
        var idx = startIdx + i;
        var artist = Array.isArray(item.artist) ? item.artist.join(', ') : item.artist;
        var q = topQuality(item.qualities);
        var qTag = q ? '<span class="quality-tag q-' + q.key + '">' + q.label + '</span>' : '';
        var cover = item.artwork || '';
        var coverHtml = cover
          ? '<img class="song-cover" src="' + escapeHtml(cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline-flex\'" /><span class="song-cover-fallback" style="display:none">♫</span>'
          : '<span class="song-cover-fallback">♫</span>';
        html += '<tr id="rank-song-' + idx + '">' +
          '<td style="width:36px"><input type="checkbox" class="rank-song-cb" data-idx="' + idx + '" onchange="updateRankBatchBtn()" /></td>' +
          '<td class="col-cover">' + coverHtml + '</td>' +
          '<td><div class="cell-title"><span class="cell-name">' + escapeHtml(item.title) + '</span>' + qTag + durationTag(item.duration) + '</div>' +
            '<div class="cell-sub">' + escapeHtml(artist) + ' · ' + escapeHtml(item.platform) + '</div></td>' +
          '<td class="col-artist">' + escapeHtml(artist) + '</td>' +
          '<td class="col-platform">' + escapeHtml(item.platform) + '</td>' +
          '<td class="col-op"><button class="btn btn-small btn-primary btn-play" onclick="playRankSong(' + idx + ')" style="margin-right:4px">播放</button>' +
            '<button class="btn btn-small btn-import" onclick="importToSongloft(' + idx + ',\'rank-song-' + idx + '\')">导入</button></td></tr>';
      });
      Array.prototype.push.apply(allSongs, songs);
      window._rankSongs = allSongs;

      if (reset) {
        html += '</tbody></table></div>';
        rankDetailSongs.innerHTML = html;
      } else {
        var tbody = document.querySelector('.rank-song-table tbody');
        if (tbody) tbody.insertAdjacentHTML('beforeend', html);
      }
      updateRankBatchBtn();
      // 加载更多按钮
      var moreEl = document.getElementById('rank-load-more');
      if (!isEnd) {
        var moreHtml = '<div id="rank-load-more" class="empty-state" style="cursor:pointer;color:var(--primary)" onclick="window.loadMoreRankSongs()">点击加载更多</div>';
        if (reset) {
          rankDetailSongs.insertAdjacentHTML('beforeend', moreHtml);
        } else {
          if (moreEl) moreEl.textContent = '点击加载更多';
          else rankDetailSongs.insertAdjacentHTML('beforeend', moreHtml);
        }
      } else {
        if (moreEl) moreEl.remove();
      }
    });
  }

  window.loadMoreRankSongs = function () {
    _loadRankPage(false);
  };

  window.toggleAllRankSongs = function (checked) {
    var cbs = document.querySelectorAll('.rank-song-cb');
    cbs.forEach(function (cb) { cb.checked = checked; });
    updateRankBatchBtn();
  };

  window.updateRankBatchBtn = function () {
    var checked = document.querySelectorAll('.rank-song-cb:checked');
    var btn = document.getElementById('rank-batch-import-btn');
    if (btn) {
      btn.style.display = '';
      btn.textContent = checked.length > 0 ? ('批量导入 (' + checked.length + ')') : '批量导入 (全部)';
    }
  };

  window.batchImportRankSongs = function () {
    var btn = document.getElementById('rank-batch-import-btn');
    // 检查是否有已勾选的歌曲
    var checked = document.querySelectorAll('.rank-song-cb:checked');
    if (checked.length > 0) {
      // 有勾选：只导入勾选的歌曲
      var indices = [];
      checked.forEach(function (cb) { indices.push(parseInt(cb.getAttribute('data-idx'), 10)); });
      _showBatchPickerWithIndices(indices);
    } else {
      // 没勾选：加载全部歌曲后全部导入
      if (!_rankCtx.isEnd) {
        if (btn) btn.textContent = '加载全部歌曲...';
        _loadAllRankPages(function () {
          if (btn) btn.textContent = '批量导入';
          var allIndices = [];
          for (var i = 0; i < (window._rankSongs || []).length; i++) allIndices.push(i);
          document.querySelectorAll('.rank-song-cb').forEach(function (cb) { cb.checked = true; });
          updateRankBatchBtn();
          _showBatchPickerWithIndices(allIndices);
        });
      } else {
        var allIndices = [];
        for (var i = 0; i < (window._rankSongs || []).length; i++) allIndices.push(i);
        _showBatchPickerWithIndices(allIndices);
      }
    }
  };

  function _showBatchPickerWithIndices(indices) {
    if (!indices || indices.length === 0) return;
    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';

    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
        var origConfirm = window.confirmPlaylistImport;
        window.confirmPlaylistImport = function () {
          var playlistId = _pickerState.playlistId;
          if (playlistId === 'new') {
            var name = document.getElementById('playlist-new-name').value.trim();
            if (!name) { alert('请输入歌单名称'); return; }
          }
          closePlaylistModal();
          _runBatchImport(indices, playlistId);
          window.confirmPlaylistImport = origConfirm;
        };
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  }

  function _loadAllRankPages(cb) {
    if (_rankCtx.isEnd || _rankCtx.loading) { if (cb) cb(); return; }
    _rankCtx.loading = true;
    var params = 'platform=' + encodeURIComponent(_rankCtx.platform) + '&id=' + encodeURIComponent(_rankCtx.id) + '&page=' + _rankCtx.page;
    if (_rankCtx.extraStr) params += '&' + _rankCtx.extraStr;
    ajax('GET', '/top-list-detail?' + params, null, function (err, data) {
      _rankCtx.loading = false;
      if (err || !data) { if (cb) cb(); return; }
      var songs = data.songs || [];
      var isEnd = data.isEnd !== false;
      if (songs.length === 0) { _rankCtx.isEnd = true; if (cb) cb(); return; }
      _rankCtx.isEnd = isEnd;
      _rankCtx.page++;
      var allSongs = window._rankSongs;
      var startIdx = allSongs.length;
      Array.prototype.push.apply(allSongs, songs);
      window._rankSongs = allSongs;
      // 追加到DOM
      var tbody = document.querySelector('.rank-song-table tbody');
      if (tbody) {
        var html = '';
        songs.forEach(function (item, i) {
          var idx = startIdx + i;
          var artist = Array.isArray(item.artist) ? item.artist.join(', ') : item.artist;
          var q = topQuality(item.qualities);
          var qTag = q ? '<span class="quality-tag q-' + q.key + '">' + q.label + '</span>' : '';
          var cover = item.artwork || '';
          var coverHtml = cover
            ? '<img class="song-cover" src="' + escapeHtml(cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline-flex\'" /><span class="song-cover-fallback" style="display:none">♫</span>'
            : '<span class="song-cover-fallback">♫</span>';
          html += '<tr id="rank-song-' + idx + '">' +
            '<td style="width:36px"><input type="checkbox" class="rank-song-cb" data-idx="' + idx + '" onchange="updateRankBatchBtn()" checked /></td>' +
            '<td class="col-cover">' + coverHtml + '</td>' +
            '<td><div class="cell-title"><span class="cell-name">' + escapeHtml(item.title) + '</span>' + qTag + durationTag(item.duration) + '</div>' +
              '<div class="cell-sub">' + escapeHtml(artist) + ' · ' + escapeHtml(item.platform) + '</div></td>' +
            '<td class="col-artist">' + escapeHtml(artist) + '</td>' +
            '<td class="col-platform">' + escapeHtml(item.platform) + '</td>' +
            '<td class="col-op"><button class="btn btn-small btn-primary btn-play" onclick="playRankSong(' + idx + ')" style="margin-right:4px">播放</button>' +
              '<button class="btn btn-small btn-import" onclick="importToSongloft(' + idx + ',\'rank-song-' + idx + '\')">导入</button></td></tr>';
        });
        tbody.insertAdjacentHTML('beforeend', html);
      }
      // 递归加载更多
      _loadAllRankPages(cb);
    });
  }

  function _showBatchPicker() {
    // 收集所有已加载的歌曲
    var totalSongs = window._rankSongs || [];
    if (totalSongs.length === 0) return;
    var indices = [];
    for (var i = 0; i < totalSongs.length; i++) indices.push(i);
    // 全选所有复选框
    document.querySelectorAll('.rank-song-cb').forEach(function (cb) { cb.checked = true; });
    updateRankBatchBtn();

    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';

    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
        var origConfirm = window.confirmPlaylistImport;
        window.confirmPlaylistImport = function () {
          var playlistId = _pickerState.playlistId;
          if (playlistId === 'new') {
            var name = document.getElementById('playlist-new-name').value.trim();
            if (!name) { alert('请输入歌单名称'); return; }
          }
          closePlaylistModal();
          _runBatchImport(indices, playlistId);
          window.confirmPlaylistImport = origConfirm;
        };
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  }

  function _runBatchImport(indices, playlistId) {
    var songs = window._rankSongs;
    if (!songs || indices.length === 0) return;
    var total = indices.length;
    var done = 0;
    var allSongIds = [];
    var importBtn = document.getElementById('rank-batch-import-btn');

    function onComplete() {
      if (importBtn) { importBtn.textContent = '已导入'; importBtn.classList.add('btn-imported'); }
      indices.forEach(function (idx) {
        var btn = document.querySelector('#rank-song-' + idx + ' .btn-import');
        if (btn) { btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
      });
      if (playlistId && allSongIds.length > 0) {
        addSongsToPlaylist(playlistId, allSongIds);
      }
    }

    function importOne(i) {
      if (i >= indices.length) { onComplete(); return; }
      var item = songs[indices[i]];
      if (!item) { importOne(i + 1); return; }
      if (importBtn) importBtn.textContent = '导入中 ' + (done + 1) + '/' + total;
      var duration = normalizeDuration(item.duration);
      var payload = [{
        title: item.title || '',
        artist: Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || ''),
        album: item.album || '',
        cover_url: item.artwork || '',
        url: '',
        duration: duration,
        dedup_key: item.id ? (item.platform + ':' + item.id) : '',
        plugin_entry_path: 'musicfree-adapter',
        source_data: JSON.stringify(item)
      }];
      ajax('POST', '/lyric', { musicItem: item }, function (err, data) {
        var lyricText = '';
        if (!err && data && data.rawLrc) lyricText = data.rawLrc;
        payload[0].lyric = lyricText;
        var xhr = new XMLHttpRequest();
        xhr.open('POST', songloftApiUrl('/api/v1/songs/remote'), true);
        xhr.setRequestHeader('Accept', 'application/json');
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onload = function () {
          done++;
          try {
            var r = JSON.parse(xhr.responseText);
            if (xhr.status === 201 && r.count > 0 && r.songs) {
              r.songs.forEach(function (s) { allSongIds.push(s.id); });
            }
          } catch (e) {}
          importOne(i + 1);
        };
        xhr.onerror = function () { done++; importOne(i + 1); };
        xhr.send(JSON.stringify(payload));
      });
    }

    function startImport() {
      importOne(0);
    }

    if (playlistId === 'new') {
      if (importBtn) importBtn.textContent = '创建歌单...';
      var name = document.getElementById('playlist-new-name').value.trim() || (songs[indices[0]] ? songs[indices[0]].title : '新歌单');
      var createXhr = new XMLHttpRequest();
      createXhr.open('POST', songloftApiUrl('/api/v1/playlists'), true);
      createXhr.setRequestHeader('Accept', 'application/json');
      createXhr.setRequestHeader('Content-Type', 'application/json');
      createXhr.onload = function () {
        try {
          var pl = JSON.parse(createXhr.responseText);
          if (createXhr.status === 201 && pl.id) {
            playlistId = pl.id;
            startImport();
          } else {
            if (importBtn) importBtn.textContent = '创建失败';
          }
        } catch (e) {
          if (importBtn) importBtn.textContent = '创建失败';
        }
      };
      createXhr.onerror = function () {
        if (importBtn) importBtn.textContent = '创建失败';
      };
      createXhr.send(JSON.stringify({ name: name, type: 'normal' }));
    } else {
      startImport();
    }
  };

  window.playRankSong = function (idx) {
    var songs = window._rankSongs;
    if (!songs || !songs[idx]) return;
    var item = songs[idx];
    lastResults = songs;
    currentIdx = idx;
    highlightRow(idx);
    resolveAndPlay(item, defaultQuality);
  };

  function hideRankDetail() {
    rankDetailEl.style.display = 'none';
    rankListEl.style.display = '';
  }

  document.getElementById('rank-back-btn').addEventListener('click', function () {
    rankDetailEl.style.display = 'none';
    rankListEl.style.display = '';
  });

  // --- 热门歌单（与排行榜逻辑一致：一次性获取所有启用插件的歌单，按平台tab切换） ---
  var hsListEl = document.getElementById('hs-list');
  var hsTagsEl = document.getElementById('hs-tags');
  var hsDetailEl = document.getElementById('hs-detail');
  var hsDetailTitle = document.getElementById('hs-detail-title');
  var hsDetailSongs = document.getElementById('hs-detail-songs');
  var allHsGroups = [];
  var currentHsPlatform = '';
  var hsCtx = { platform: '', id: '', page: 1, isEnd: false, loading: false };

  function renderHsGroups(platform) {
    var filtered = platform ? allHsGroups.filter(function (g) { return g.platform === platform; }) : allHsGroups;
    if (filtered.length === 0) {
      hsListEl.innerHTML = '<div class="empty-state">该平台暂无热门歌单</div>';
      return;
    }
    var html = '';
    filtered.forEach(function (group) {
      if (group.title) {
        html += '<div class="rank-group-title">' + escapeHtml(group.title) + '</div>';
      }
      html += '<div class="rank-grid">';
      (group.items || []).forEach(function (item) {
        var safeName = escapeHtml(item.title || '未知');
        var safeDesc = escapeHtml(item.description || '');
        var cover = item.coverImg || item.artwork || '';
        var dataAttrs = 'data-platform="' + escapeHtml(item.platform || '') + '"' +
          ' data-id="' + escapeHtml(item.id || '') + '"' +
          ' data-title="' + safeName + '"';
        var extraKeys = [];
        for (var k in item) {
          if (['id', 'title', 'description', 'coverImg', 'artwork', 'platform'].indexOf(k) === -1) {
            extraKeys.push(k + '=' + encodeURIComponent(String(item[k])));
          }
        }
        dataAttrs += ' data-extra="' + escapeHtml(extraKeys.join('&')) + '"';
        html += '<div class="rank-card" onclick="openHotSheet(this)" ' + dataAttrs + '>' +
          '<img class="rank-card-cover" src="' + (cover || '') + '" alt="' + safeName + '" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
          '<div class="rank-card-cover rank-card-cover-fallback" style="display:' + (cover ? 'none' : 'flex') + '"><span class="material-symbols-outlined">queue_music</span></div>' +
          '<div class="rank-card-body"><h3>' + safeName + '</h3><p>' + safeDesc + '</p></div></div>';
      });
      html += '</div>';
    });
    hsListEl.innerHTML = html;
  }

  function loadHotSheetLists() {
    hsDetailEl.style.display = 'none';
    hsListEl.style.display = '';
    hsListEl.innerHTML = '<div class="empty-state">加载中...</div>';
    hsTagsEl.innerHTML = '';
    ajax('GET', '/recommend-sheets', null, function (err, data) {
      if (err || !data) {
        hsListEl.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      allHsGroups = data.groups || [];
      if (allHsGroups.length === 0) {
        hsListEl.innerHTML = '<div class="empty-state">暂无热门歌单，请确认已安装支持热门歌单的插件</div>';
        return;
      }
      var platforms = [];
      var seen = {};
      allHsGroups.forEach(function (g) {
        if (!seen[g.platform]) {
          seen[g.platform] = true;
          platforms.push(g.platform);
        }
      });
      // 保留上次选中的平台，避免重进页面/打开详情时回落到第一个
      var activeHs = platforms.indexOf(currentHsPlatform) !== -1 ? currentHsPlatform : platforms[0];
      var tabsHtml = '';
      platforms.forEach(function (p) {
        tabsHtml += '<span class="rank-tab' + (p === activeHs ? ' active' : '') + '" data-hs-platform="' + escapeHtml(p) + '">' + escapeHtml(p) + '</span>';
      });
      hsTagsEl.innerHTML = tabsHtml;
      Array.from(hsTagsEl.children).forEach(function (tab) {
        tab.addEventListener('click', function () {
          var prev = hsTagsEl.querySelector('.active');
          if (prev) prev.classList.remove('active');
          tab.classList.add('active');
          currentHsPlatform = tab.getAttribute('data-hs-platform');
          renderHsGroups(currentHsPlatform);
        });
      });
      currentHsPlatform = activeHs;
      renderHsGroups(currentHsPlatform);
    });
  }

  window.openHotSheet = function (el) {
    // 已在“热门歌单”页时不再切换，否则会重载列表并覆盖详情（原 50ms 延时即为规避此问题）
    var hsPageEl = document.querySelector('.tab-page[data-page="hotsheet"]');
    var alreadyOnHs = !!(hsPageEl && hsPageEl.classList.contains('active'));
    if (!alreadyOnHs) switchTab('hotsheet');

    var openHsDetail = function () {
      hsCtx.platform = el.getAttribute('data-platform');
      hsCtx.id = el.getAttribute('data-id');
      hsCtx.extraStr = el.getAttribute('data-extra') || '';
      hsCtx.page = 1;
      hsCtx.isEnd = false;
      hsCtx.loading = false;
      var title = el.getAttribute('data-title');

      hsListEl.style.display = 'none';
      hsDetailEl.style.display = '';
      hsDetailTitle.textContent = title || '歌单详情';

      var oldBatchBtn = document.getElementById('hs-batch-import-btn');
      if (!oldBatchBtn) {
        var hdr = document.querySelector('#hs-detail .rank-detail-header');
        if (hdr) {
          var bBtn = document.createElement('button');
          bBtn.className = 'btn btn-small btn-import';
          bBtn.id = 'hs-batch-import-btn';
          bBtn.textContent = '批量导入';
          bBtn.onclick = batchImportHsSongs;
          bBtn.style.cssText = 'display:none;margin-left:auto';
          hdr.appendChild(bBtn);
        }
      } else {
        oldBatchBtn.style.display = 'none';
      }

      hsDetailSongs.innerHTML = '<div class="empty-state">加载中...</div>';
      window._hsSongs = [];
      _loadHsPage(true);
    };
    // 页面未发生切换时立即打开详情，不需要等待列表重置
    if (alreadyOnHs) openHsDetail();
    else setTimeout(openHsDetail, 50);
  };

  function _loadHsPage(reset) {
    if (hsCtx.loading) return;
    if (!reset && hsCtx.isEnd) return;
    hsCtx.loading = true;
    if (reset) {
      hsDetailSongs.innerHTML = '<div class="empty-state">加载中...</div>';
      window._hsSongs = [];
      hsCtx.page = 1;
    } else {
      var loader = document.getElementById('hs-load-more');
      if (loader) loader.textContent = '加载中...';
    }
    var params = 'platform=' + encodeURIComponent(hsCtx.platform) + '&id=' + encodeURIComponent(hsCtx.id) + '&page=' + hsCtx.page + '&pageSize=50';
    if (hsCtx.extraStr) params += '&' + hsCtx.extraStr;
    ajax('GET', '/recommend-sheets/detail?' + params, null, function (err, data) {
      hsCtx.loading = false;
      if (err || !data) {
        if (reset) hsDetailSongs.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      var songs = data.songs || [];
      var isEnd = data.isEnd !== false;
      if (songs.length === 0 && reset) {
        hsDetailSongs.innerHTML = '<div class="empty-state">该歌单暂无内容</div>';
        return;
      }
      if (songs.length === 0) { hsCtx.isEnd = true; return; }
      hsCtx.isEnd = isEnd;
      hsCtx.page++;
      var allSongs = reset ? [] : window._hsSongs;
      var startIdx = allSongs.length;
      var html = '';
      if (reset) {
        html = '<div class="table-wrap"><table class="data-table songs hs-song-table"><thead><tr>' +
          '<th style="width:36px"><input type="checkbox" id="hs-select-all" onchange="toggleAllHsSongs(this.checked)" /></th>' +
          '<th class="col-cover"></th><th>歌曲名</th><th class="col-artist">艺术家</th><th class="col-platform">来源</th><th></th></tr></thead><tbody>';
      }
      songs.forEach(function (item, i) {
        var idx = startIdx + i;
        var artist = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
        var cover = item.artwork || '';
        var coverHtml = cover
          ? '<img class="song-cover" src="' + escapeHtml(cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline-flex\'" /><span class="song-cover-fallback" style="display:none">♫</span>'
          : '<span class="song-cover-fallback">♫</span>';
        html += '<tr id="hs-song-' + idx + '">' +
          '<td style="width:36px"><input type="checkbox" class="hs-song-cb" data-idx="' + idx + '" onchange="updateHsBatchBtn()" /></td>' +
          '<td class="col-cover">' + coverHtml + '</td>' +
          '<td><div class="cell-title"><span class="cell-name">' + escapeHtml(item.title) + '</span>' + durationTag(item.duration) + '</div>' +
            '<div class="cell-sub">' + escapeHtml(artist) + ' · ' + escapeHtml(item.platform) + '</div></td>' +
          '<td class="col-artist">' + escapeHtml(artist) + '</td>' +
          '<td class="col-platform">' + escapeHtml(item.platform) + '</td>' +
          '<td class="col-op">' +
            '<button class="btn btn-small btn-primary btn-play" onclick="playHsSong(' + idx + ')" style="margin-right:4px">播放</button>' +
            '<button class="btn btn-small btn-import" onclick="importToSongloft(' + idx + ',\'hs-song-' + idx + '\')">导入</button></td></tr>';
      });
      Array.prototype.push.apply(allSongs, songs);
      window._hsSongs = allSongs;

      if (reset) {
        html += '</tbody></table></div>';
        hsDetailSongs.innerHTML = html;
      } else {
        var tbody = document.querySelector('.hs-song-table tbody');
        if (tbody) tbody.insertAdjacentHTML('beforeend', html);
      }
      updateHsBatchBtn();
      // 加载更多按钮
      var moreEl = document.getElementById('hs-load-more');
      if (!isEnd) {
        var moreHtml = '<div id="hs-load-more" class="empty-state" style="cursor:pointer;color:var(--primary)" onclick="loadMoreHsSongs()">点击加载更多</div>';
        if (reset) {
          hsDetailSongs.insertAdjacentHTML('beforeend', moreHtml);
        } else {
          if (moreEl) moreEl.textContent = '点击加载更多';
          else hsDetailSongs.insertAdjacentHTML('beforeend', moreHtml);
        }
      } else {
        if (moreEl) moreEl.remove();
      }
    });
  }

  window.playHsSong = function (idx) {
    var songs = window._hsSongs;
    if (!songs || !songs[idx]) return;
    lastResults = songs;
    currentIdx = idx;
    resolveAndPlay(songs[idx], defaultQuality);
  }

  window.toggleAllHsSongs = function (checked) {
    var cbs = document.querySelectorAll('.hs-song-cb');
    cbs.forEach(function (cb) { cb.checked = checked; });
    updateHsBatchBtn();
  };

  window.updateHsBatchBtn = function () {
    var checked = document.querySelectorAll('.hs-song-cb:checked');
    var btn = document.getElementById('hs-batch-import-btn');
    if (btn) {
      btn.style.display = '';
      btn.textContent = checked.length > 0 ? ('批量导入 (' + checked.length + ')') : '批量导入 (全部)';
    }
  };

  window.loadMoreHsSongs = function () {
    _loadHsPage(false);
  };

  window.batchImportHsSongs = function () {
    var btn = document.getElementById('hs-batch-import-btn');
    var checked = document.querySelectorAll('.hs-song-cb:checked');
    if (checked.length > 0) {
      var indices = [];
      checked.forEach(function (cb) { indices.push(parseInt(cb.getAttribute('data-idx'), 10)); });
      _showHsBatchPickerWithIndices(indices);
    } else {
      if (!hsCtx.isEnd) {
        if (btn) btn.textContent = '加载全部歌曲...';
        _loadAllHsPages(function () {
          if (btn) btn.textContent = '批量导入';
          var allIndices = [];
          for (var i = 0; i < (window._hsSongs || []).length; i++) allIndices.push(i);
          document.querySelectorAll('.hs-song-cb').forEach(function (cb) { cb.checked = true; });
          updateHsBatchBtn();
          _showHsBatchPickerWithIndices(allIndices);
        });
      } else {
        var allIndices = [];
        for (var i = 0; i < (window._hsSongs || []).length; i++) allIndices.push(i);
        _showHsBatchPickerWithIndices(allIndices);
      }
    }
  };

  function _loadAllHsPages(cb) {
    if (hsCtx.isEnd || hsCtx.loading) { if (cb) cb(); return; }
    hsCtx.loading = true;
    var params = 'platform=' + encodeURIComponent(hsCtx.platform) + '&id=' + encodeURIComponent(hsCtx.id) + '&page=' + hsCtx.page + '&pageSize=50';
    if (hsCtx.extraStr) params += '&' + hsCtx.extraStr;

    ajax('GET', '/recommend-sheets/detail?' + params, null, function (err, data) {
      hsCtx.loading = false;
      if (err || !data) { if (cb) cb(); return; }
      var songs = data.songs || [];
      var isEnd = data.isEnd !== false;
      if (songs.length === 0) { hsCtx.isEnd = true; if (cb) cb(); return; }
      hsCtx.isEnd = isEnd;
      hsCtx.page++;
      var allSongs = window._hsSongs;
      var startIdx = allSongs.length;
      Array.prototype.push.apply(allSongs, songs);
      window._hsSongs = allSongs;
      var tbody = document.querySelector('.hs-song-table tbody');
      if (tbody) {
        var html = '';
        songs.forEach(function (item, i) {
          var idx = startIdx + i;
          var artist = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
          var cover = item.artwork || '';
          var coverHtml = cover
            ? '<img class="song-cover" src="' + escapeHtml(cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline-flex\'" /><span class="song-cover-fallback" style="display:none">♫</span>'
            : '<span class="song-cover-fallback">♫</span>';
          html += '<tr id="hs-song-' + idx + '">' +
            '<td style="width:36px"><input type="checkbox" class="hs-song-cb" data-idx="' + idx + '" onchange="updateHsBatchBtn()" checked /></td>' +
            '<td class="col-cover">' + coverHtml + '</td>' +
            '<td><div class="cell-title"><span class="cell-name">' + escapeHtml(item.title) + '</span>' + durationTag(item.duration) + '</div>' +
              '<div class="cell-sub">' + escapeHtml(artist) + ' · ' + escapeHtml(item.platform) + '</div></td>' +
            '<td class="col-artist">' + escapeHtml(artist) + '</td>' +
            '<td class="col-platform">' + escapeHtml(item.platform) + '</td>' +
            '<td class="col-op"><button class="btn btn-small btn-primary btn-play" onclick="playHsSong(' + idx + ')" style="margin-right:4px">播放</button>' +
              '<button class="btn btn-small btn-import" onclick="importToSongloft(' + idx + ',\'hs-song-' + idx + '\')">导入</button></td></tr>';
        });
        tbody.insertAdjacentHTML('beforeend', html);
      }
      _loadAllHsPages(cb);
    });
  }

  function _showHsBatchPickerWithIndices(indices) {
    if (!indices || indices.length === 0) return;
    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';

    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
        var origConfirm = window.confirmPlaylistImport;
        window.confirmPlaylistImport = function () {
          var playlistId = _pickerState.playlistId;
          if (playlistId === 'new') {
            var name = document.getElementById('playlist-new-name').value.trim();
            if (!name) { alert('请输入歌单名称'); return; }
          }
          closePlaylistModal();
          _runHsBatchImport(indices, playlistId);
          window.confirmPlaylistImport = origConfirm;
        };
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  }

  function _runHsBatchImport(indices, playlistId) {
    var songs = window._hsSongs;
    if (!songs || indices.length === 0) return;
    var total = indices.length;
    var done = 0;
    var allSongIds = [];
    var importBtn = document.getElementById('hs-batch-import-btn');

    function onComplete() {
      if (importBtn) { importBtn.textContent = '已导入'; importBtn.classList.add('btn-imported'); }
      indices.forEach(function (idx) {
        var btn = document.querySelector('#hs-song-' + idx + ' .btn-import');
        if (btn) { btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
      });
      if (playlistId && allSongIds.length > 0) {
        addSongsToPlaylist(playlistId, allSongIds);
      }
    }

    function importOne(i) {
      if (i >= indices.length) { onComplete(); return; }
      var item = songs[indices[i]];
      if (!item) { importOne(i + 1); return; }
      if (importBtn) importBtn.textContent = '导入中 ' + (done + 1) + '/' + total;
      var duration = normalizeDuration(item.duration);
      var payload = [{
        title: item.title || '',
        artist: Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || ''),
        album: item.album || '',
        cover_url: item.artwork || '',
        url: '',
        duration: duration,
        dedup_key: item.id ? (item.platform + ':' + item.id) : '',
        plugin_entry_path: 'musicfree-adapter',
        source_data: JSON.stringify(item)
      }];
      ajax('POST', '/lyric', { musicItem: item }, function (err, data) {
        var lyricText = '';
        if (!err && data && data.rawLrc) lyricText = data.rawLrc;
        payload[0].lyric = lyricText;
        var xhr = new XMLHttpRequest();
        xhr.open('POST', songloftApiUrl('/api/v1/songs/remote'), true);
        xhr.setRequestHeader('Accept', 'application/json');
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onload = function () {
          done++;
          try {
            var r = JSON.parse(xhr.responseText);
            if (xhr.status === 201 && r.count > 0 && r.songs) {
              r.songs.forEach(function (s) { allSongIds.push(s.id); });
            }
          } catch (e) {}
          importOne(i + 1);
        };
        xhr.onerror = function () { done++; importOne(i + 1); };
        xhr.send(JSON.stringify(payload));
      });
    }

    function startImport() {
      importOne(0);
    }

    if (playlistId === 'new') {
      if (importBtn) importBtn.textContent = '创建歌单...';
      var name = document.getElementById('playlist-new-name').value.trim() || (songs[indices[0]] ? songs[indices[0]].title : '新歌单');
      var createXhr = new XMLHttpRequest();
      createXhr.open('POST', songloftApiUrl('/api/v1/playlists'), true);
      createXhr.setRequestHeader('Accept', 'application/json');
      createXhr.setRequestHeader('Content-Type', 'application/json');
      createXhr.onload = function () {
        try {
          var pl = JSON.parse(createXhr.responseText);
          if (createXhr.status === 201 && pl.id) {
            playlistId = pl.id;
            startImport();
          } else {
            if (importBtn) importBtn.textContent = '创建失败';
          }
        } catch (e) {
          if (importBtn) importBtn.textContent = '创建失败';
        }
      };
      createXhr.onerror = function () {
        if (importBtn) importBtn.textContent = '创建失败';
      };
      createXhr.send(JSON.stringify({ name: name, type: 'normal' }));
    } else {
      startImport();
    }
  }

  function hideHotSheetDetail() {
    hsDetailEl.style.display = 'none';
    hsListEl.style.display = '';
    var batchBtn = document.getElementById('hs-batch-import-btn');
    if (batchBtn) batchBtn.style.display = 'none';
  }

  document.getElementById('hs-back-btn').addEventListener('click', function () {
    hsDetailEl.style.display = 'none';
    hsListEl.style.display = '';
  });

  // --- 用户变量编辑 ---
  var editingVarsUrl = '';

  window.openVarsModal = function (url, platform) {
    editingVarsUrl = url;
    document.getElementById('vars-modal-title').textContent = '变量设置 - ' + platform;
    document.getElementById('vars-editor').value = '';
    document.getElementById('vars-status').innerHTML = '';
    document.getElementById('vars-modal').style.display = 'flex';
    ajax('GET', '/plugin-vars?url=' + encodeURIComponent(url), null, function (err, data) {
      if (err || !data || data.error) {
        document.getElementById('vars-editor').value = '{\n  "error": "无法加载变量"\n}';
        return;
      }
      document.getElementById('vars-editor').value = JSON.stringify(data.variables || {}, null, 2);
    });
  };

  window.closeVarsModal = function () {
    document.getElementById('vars-modal').style.display = 'none';
    editingVarsUrl = '';
  };

  window.saveVars = function () {
    var text = document.getElementById('vars-editor').value.trim();
    var varsEl = document.getElementById('vars-status');
    var saveBtn = document.getElementById('vars-save-btn');
    try {
      var parsed = text ? JSON.parse(text) : {};
      if (typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('必须是一个 JSON 对象');
      }
      saveBtn.disabled = true;
      ajax('PUT', '/plugin-vars', { url: editingVarsUrl, variables: parsed }, function (err, data) {
        saveBtn.disabled = false;
        if (err || !data || !data.success) {
          varsEl.innerHTML = '<div class="message error-message">保存失败</div>';
        } else {
          varsEl.innerHTML = '<div class="message success-message">保存成功</div>';
        }
      });
    } catch (e) {
      varsEl.innerHTML = '<div class="message error-message">JSON 格式错误: ' + e.message + '</div>';
    }
  };

  // 点击遮罩层关闭弹窗
  document.getElementById('vars-modal').addEventListener('click', function (e) {
    if (e.target === this) closeVarsModal();
  });

  // --- 订阅设置（服务端持久化） ---
  var subscriptions = [];
  var editingSubIdx = -1; // 当前正在编辑的订阅索引，-1 表示新增模式

  function loadSubscriptions(cb) {
    ajax('GET', '/subscriptions', null, function (err, data) {
      if (err || !data) {
        subscriptions = [];
      } else {
        subscriptions = data.subscriptions || [];
      }
      if (cb) cb();
    });
  }

  function renderSubList() {
    var listEl = document.getElementById('sub-list');
    if (!listEl) return;
    if (subscriptions.length === 0) {
      listEl.innerHTML = '<div class="empty-state">暂无订阅源，添加一个订阅链接以批量管理插件</div>';
      return;
    }
    var html = '';
    subscriptions.forEach(function (sub, idx) {
      var url = sub.url || '';
      var updatedAt = sub.updatedAt ? new Date(sub.updatedAt).toLocaleString() : '未更新';
      var count = typeof sub.pluginCount === 'number' && sub.pluginCount > 0 ? sub.pluginCount + ' 个插件' : '';
      var meta = count ? (count + ' · 更新于 ' + updatedAt) : ('更新于 ' + updatedAt);
      var editingCls = idx === editingSubIdx ? ' editing' : '';
      html += '<div class="sub-item' + editingCls + '">' +
        '<div class="sub-item-icon">&#128246;</div>' +
        '<div class="sub-item-info">' +
          '<div class="sub-item-url">' + escapeHtml(url) + '</div>' +
          '<div class="sub-item-meta">' + escapeHtml(meta) + '</div>' +
        '</div>' +
        '<button class="sub-item-btn" title="修改订阅地址" onclick="editSubscription(' + idx + ')">&#9998;</button>' +
        '<button class="sub-item-btn sub-item-remove" title="删除订阅" onclick="removeSubscription(' + idx + ')">&times;</button>' +
      '</div>';
    });
    listEl.innerHTML = html;
  }

  // 切换输入区为"新增"或"编辑"模式
  function updateInputMode() {
    var addBtn = document.getElementById('sub-add-btn');
    var cancelBtn = document.getElementById('sub-cancel-btn');
    var inputRow = document.querySelector('.sub-input-row');
    var input = document.getElementById('sub-url-input');
    if (editingSubIdx >= 0) {
      addBtn.textContent = '保存修改';
      addBtn.classList.add('btn-import');
      cancelBtn.style.display = '';
      inputRow.classList.add('editing');
      input.focus();
    } else {
      addBtn.textContent = '+ 添加订阅';
      addBtn.classList.remove('btn-import');
      cancelBtn.style.display = 'none';
      inputRow.classList.remove('editing');
    }
  }

  // 取消编辑，回到新增模式
  window.cancelEdit = function () {
    editingSubIdx = -1;
    document.getElementById('sub-url-input').value = '';
    updateInputMode();
    renderSubList();
  };

  window.openSubModal = function () {
    document.getElementById('sub-modal').style.display = 'flex';
    editingSubIdx = -1;
    document.getElementById('sub-url-input').value = '';
    updateInputMode();
    loadSubscriptions(function () {
      renderSubList();
    });
  };

  window.openSubModalAndUpdate = function () {
    openSubModal();
    setTimeout(function () { updateAllSubscriptions(); }, 300);
  };

  window.closeSubModal = function () {
    document.getElementById('sub-modal').style.display = 'none';
    editingSubIdx = -1;
  };

  document.getElementById('sub-modal').addEventListener('click', function (e) {
    if (e.target === this) closeSubModal();
  });

  // 点击修改：把订阅地址填入输入框，进入编辑模式
  window.editSubscription = function (idx) {
    var sub = subscriptions[idx];
    if (!sub) return;
    editingSubIdx = idx;
    document.getElementById('sub-url-input').value = sub.url;
    updateInputMode();
    renderSubList();
  };

  window.addSubscription = function () {
    var input = document.getElementById('sub-url-input');
    var url = (input.value || '').trim();
    if (!url) {
      alert('请输入订阅链接');
      return;
    }
    // 编辑模式：更新订阅地址
    if (editingSubIdx >= 0) {
      var oldSub = subscriptions[editingSubIdx];
      if (!oldSub) { cancelEdit(); return; }
      if (url === oldSub.url) {
        // 地址未改动，直接退出编辑
        cancelEdit();
        return;
      }
      ajax('PUT', '/subscriptions', { url: oldSub.url, newUrl: url }, function (err, data) {
        if (err || !data) {
          alert('修改失败（网络错误）');
          return;
        }
        if (data.error) {
          alert(data.error);
          return;
        }
        if (!data.success) {
          alert('修改失败');
          return;
        }
        // 更新本地数据
        subscriptions[editingSubIdx] = data.subscription;
        cancelEdit();
      });
      return;
    }
    // 新增模式
    ajax('POST', '/subscriptions', { url: url }, function (err, data) {
      if (err || !data) {
        alert('添加失败（网络错误）');
        return;
      }
      if (data.error) {
        alert(data.error);
        return;
      }
      if (!data.success) {
        alert('添加失败');
        return;
      }
      subscriptions.push(data.subscription);
      input.value = '';
      renderSubList();
      // 自动更新该订阅
      updateSubscription(subscriptions.length - 1);
    });
  };

  window.removeSubscription = function (idx) {
    var sub = subscriptions[idx];
    if (!sub) return;
    if (!confirm('确认删除此订阅源？')) return;
    ajax('DELETE', '/subscriptions', { url: sub.url }, function (err, data) {
      if (err || !data || !data.success) {
        alert('删除失败');
        return;
      }
      subscriptions.splice(idx, 1);
      renderSubList();
    });
  };

  // 从订阅地址获取插件 URL 列表
  function fetchSubPlugins(url, callback) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        // 支持多种格式：数组、{plugins:[]}、{data:[]}
        var list = [];
        if (Array.isArray(data)) {
          list = data;
        } else if (Array.isArray(data.plugins)) {
          list = data.plugins;
        } else if (Array.isArray(data.data)) {
          list = data.data;
        } else if (Array.isArray(data.list)) {
          list = data.list;
        }
        // 提取 URL：字符串直接用，对象取 url/link/uri 字段
        var urls = list.map(function (item) {
          if (typeof item === 'string') return item;
          return item.url || item.link || item.uri || '';
        }).filter(function (u) { return u && /^https?:\/\//i.test(u); });
        callback(null, urls);
      } catch (e) {
        callback(e, null);
      }
    };
    xhr.onerror = function () {
      callback(new Error('网络错误'), null);
    };
    xhr.send();
  }

  // 更新单个订阅（拉取插件列表并批量安装）
  function updateSubscription(idx, cb) {
    var sub = subscriptions[idx];
    if (!sub) { if (cb) cb(); return; }
    fetchSubPlugins(sub.url, function (err, urls) {
      if (err) {
        alert('订阅 ' + sub.url + ' 获取失败：' + err.message);
        if (cb) cb(err);
        return;
      }
      // 更新服务端的订阅记录（插件数量、更新时间）
      ajax('PUT', '/subscriptions', { url: sub.url, pluginCount: urls.length }, function () {
        sub.updatedAt = Date.now();
        sub.pluginCount = urls.length;
        renderSubList();
      });
      // 依次安装/更新插件
      var i = 0;
      function installNext() {
        if (i >= urls.length) {
          loadPluginList();
          if (cb) cb(null, urls.length);
          return;
        }
        ajax('POST', '/plugins', { url: urls[i], force: true }, function () {
          i++;
          installNext();
        });
      }
      installNext();
    });
  }

  window.updateAllSubscriptions = function () {
    if (subscriptions.length === 0) {
      showToast('暂无订阅源', true);
      return;
    }
    var btn = document.querySelector('#sub-modal .modal-footer .btn');
    var progressWrap = document.getElementById('sub-update-progress');
    var progressBar = document.getElementById('sub-update-bar');
    var progressText = document.getElementById('sub-update-text');
    var progressCount = document.getElementById('sub-update-count');

    btn.disabled = true;
    progressWrap.style.display = '';
    progressBar.style.width = '0%';
    progressCount.textContent = '0/' + subscriptions.length;

    var done = 0;
    var total = subscriptions.length;
    function next() {
      if (done >= total) {
        btn.disabled = false;
        progressText.textContent = '全部订阅已更新完成';
        progressBar.style.width = '100%';
        progressCount.textContent = total + '/' + total;
        setTimeout(function () { progressWrap.style.display = 'none'; }, 3000);
        return;
      }
      var sub = subscriptions[done];
      progressText.textContent = '正在更新：' + (sub.name || sub.url);
      updateSubscription(done, function () {
        done++;
        var pct = Math.round(done / total * 100);
        progressBar.style.width = pct + '%';
        progressCount.textContent = done + '/' + total;
        next();
      });
    }
    next();
  };

  // ===== 三方歌单导入 =====
  var tpSongs = [];
  var tpSelectedSongs = [];
  var _tpMatchCache = {};
  var _tpImportState = null;

  function switchToTpTab() {
    // no-op on tab switch
  }

  // 三方平台切换：更新 placeholder 与提示
  var tpPlatformHints = {
    kugou: {
      placeholder: '粘贴酷狗歌单链接或输入酷狗码（纯数字）',
      hint: '支持酷狗概念版/标准版歌单链接，或直接输入酷狗码（纯数字）'
    },
    kuwo: {
      placeholder: '粘贴酷我歌单分享链接，如 https://m.kuwo.cn/newh5app/playlist_detail/xxx',
      hint: '支持酷我音乐歌单分享链接（如 m.kuwo.cn/newh5app/playlist_detail/xxx）'
    },
    netease: {
      placeholder: '粘贴网易云歌单分享链接，如 https://music.163.com/#/playlist?id=xxx',
      hint: '支持网易云音乐歌单分享链接（如 music.163.com/playlist?id=xxx），可直接输入歌单ID'
    },
    qq: {
      placeholder: '粘贴QQ音乐歌单链接或短链',
      hint: '支持 y.qq.com/i2.y.qq.com 歌单直链、c6.y.qq.com 短链，或直接输入歌单ID'
    }
  };
  var tpPlatformEl = document.getElementById('tp-platform');
  var tpUrlEl = document.getElementById('tp-url');
  var tpHintEl = document.getElementById('tp-hint');
  function updateTpPlatformUI() {
    var p = tpPlatformEl.value || 'kugou';
    var cfg = tpPlatformHints[p] || tpPlatformHints.kugou;
    tpUrlEl.placeholder = cfg.placeholder;
    if (tpHintEl) tpHintEl.textContent = cfg.hint;
  }
  tpPlatformEl.addEventListener('change', updateTpPlatformUI);
  updateTpPlatformUI();

  document.getElementById('tp-parse-btn').addEventListener('click', async function () {
    var url = tpUrlEl.value.trim();
    if (!url) { alert('请输入歌单链接'); return; }
    var platform = tpPlatformEl.value || 'kugou';
    var btn = document.getElementById('tp-parse-btn');
    btn.disabled = true; btn.textContent = '解析中...';
    try {
      var resp = await fetch(apiUrl('/api/third-party/parse'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: url, platform: platform }) });
      var data = await resp.json();
      if (data.error) { alert('解析失败: ' + data.error); return; }
      tpSongs = data.songs || [];
      tpSelectedSongs = [];
      _tpMatchCache = {};
      document.getElementById('tp-list-title').textContent = data.playlistName ? ('歌曲列表 (' + data.playlistName + ') - ' + tpSongs.length + ' 首') : ('歌曲列表 (' + tpSongs.length + ' 首)');
      renderTpSongList();
      document.getElementById('tp-list').style.display = '';
    } catch (e) { alert('解析失败: ' + String(e)); }
    finally { btn.disabled = false; btn.textContent = '解析歌单'; }
  });

  document.getElementById('tp-clear-btn').addEventListener('click', function () {
    document.getElementById('tp-url').value = '';
    document.getElementById('tp-list').style.display = 'none';
    tpSongs = []; tpSelectedSongs = []; _tpMatchCache = {};
  });

  function renderTpSongList() {
    var container = document.getElementById('tp-song-list');
    if (!tpSongs.length) { container.innerHTML = '<div class="empty-state">歌单为空</div>'; return; }
    var html = '<div class="table-wrap"><table class="data-table songs tp-song-table"><thead><tr><th style="width:36px"><input type="checkbox" id="tp-select-all-header" onchange="toggleAllTpSongs(this.checked)" /></th><th class="col-cover"></th><th>歌曲名</th><th class="col-artist">艺术家</th><th></th></tr></thead><tbody>';
    tpSongs.forEach(function (item, idx) {
      var artist = item.singer || '';
      var cover = item.cover || '';
      var coverHtml = cover
        ? '<img class="song-cover" src="' + escapeHtml(cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline-flex\'" /><span class="song-cover-fallback" style="display:none">♫</span>'
        : '<span class="song-cover-fallback">♫</span>';
      var sub = escapeHtml(artist) + (item.albumName ? ' · ' + escapeHtml(item.albumName) : '');
      var subLine = '<div class="cell-sub">' + sub + '</div>';
      html += '<tr id="tp-row-' + idx + '">' +
        '<td style="width:36px"><input type="checkbox" class="tp-song-cb" data-idx="' + idx + '" onchange="onTpCbChange(' + idx + ', this.checked)" /></td>' +
        '<td class="col-cover">' + coverHtml + '</td>' +
        '<td><div class="cell-title">' + escapeHtml(item.name || '未知') + durationTag(item.duration) + '</div>' + subLine + '</td>' +
        '<td class="col-artist">' + escapeHtml(artist) + '</td>' +
        '<td class="col-op"><button class="btn btn-small btn-primary btn-play" onclick="playTpSong(' + idx + ', this)" style="margin-right:4px">播放</button><button class="btn btn-small btn-import" onclick="tpImportOne(' + idx + ', this)">导入</button></td></tr>';
    });
    html += '</tbody></table></div>';
    container.innerHTML = html;
    updateTpSelectedCount();
  }

  window.onTpCbChange = function (idx, checked) {
    var song = tpSongs[idx];
    if (checked) {
      if (tpSelectedSongs.indexOf(song) === -1) tpSelectedSongs.push(song);
    } else {
      tpSelectedSongs = tpSelectedSongs.filter(function (s) { return s !== song; });
    }
    updateTpSelectedCount();
  };

  window.toggleAllTpSongs = function (checked) {
    if (checked) {
      tpSelectedSongs = tpSongs.slice();
    } else {
      tpSelectedSongs = [];
    }
    updateTpSelectedCount();
  };

  // 单曲导入：先弹窗选歌单，确认后匹配并导入
  window.tpImportOne = function (idx, btn) {
    var song = tpSongs[idx];
    if (!song) return;
    _tpImportState = { songs: [song], total: 1, matched: [], failed: [], localMatched: 0, pluginMatched: 0, localSkipped: 0, sourceButtons: [btn] };
    showTpPlaylistPicker();
  };

  // 批量导入：先弹窗选歌单，确认后批量匹配并导入
  document.getElementById('tp-batch-import-btn').addEventListener('click', function () {
    var checked = document.querySelectorAll('#tp-song-list .tp-song-cb:checked');
    if (checked.length === 0) { showToast('请先勾选歌曲', true); return; }
    var selectedSongs = [];
    checked.forEach(function (cb) { var idx = parseInt(cb.getAttribute('data-idx'), 10); if (tpSongs[idx]) selectedSongs.push(tpSongs[idx]); });
    if (selectedSongs.length === 0) return;
    // 收集对应的行按钮用于状态更新
    var buttons = [];
    selectedSongs.forEach(function (s) {
      var rowIdx = tpSongs.indexOf(s);
      var row = rowIdx >= 0 ? document.getElementById('tp-row-' + rowIdx) : null;
      if (row) {
        var b = row.querySelector('.btn-import');
        if (b) buttons.push(b);
      }
    });
    _tpImportState = { songs: selectedSongs, total: selectedSongs.length, matched: [], failed: [], localMatched: 0, pluginMatched: 0, localSkipped: 0, sourceButtons: buttons };
    showTpPlaylistPicker();
  });

  function showTpPlaylistPicker() {
    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';
    _pickerState.playlistId = null;

    // 复用统一的歌单列表 API 与 renderPlaylistList
    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
        // 默认选中"不导入歌单"
        selectPlaylist('');
        // 覆盖确认函数，执行三方导入后恢复
        var origConfirm = window.confirmPlaylistImport;
        window.confirmPlaylistImport = function () {
          var playlistId = _pickerState.playlistId;
          if (playlistId === 'new') {
            var name = document.getElementById('playlist-new-name').value.trim();
            if (!name) { alert('请输入歌单名称'); return; }
          }
          closePlaylistModal();
          executeTpImport(playlistId);
          window.confirmPlaylistImport = origConfirm;
        };
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  }

  function executeTpImport(playlistId) {
    var importBtn = document.getElementById('tp-batch-import-btn');
    var songs = _tpImportState.songs || [];
    var total = songs.length;
    var matched = [];
    var failed = [];
    var allSongIds = [];
    var localMatched = 0, pluginMatched = 0, localSkipped = 0, done = 0;
    var sourceButtons = _tpImportState.sourceButtons || [];

    // 标记按钮为匹配/导入中
    if (importBtn) { importBtn.disabled = true; importBtn.textContent = '匹配中...'; }
    sourceButtons.forEach(function (b) { if (b) { b.disabled = true; b.textContent = '匹配中...'; } });

    function setBtnText() {
      if (importBtn) importBtn.textContent = (done < total ? '匹配中 ' : '导入中 ') + (Math.min(done, total)) + '/' + total;
    }

    function onComplete() {
      // 处理新建歌单后添加歌曲
      function finish() {
        if (importBtn) { importBtn.disabled = false; importBtn.textContent = '批量导入'; }
        sourceButtons.forEach(function (b) { if (b) { b.disabled = false; b.textContent = '已导入'; b.classList.add('btn-imported'); } });
        if (targetPlaylistId && allSongIds.length > 0) {
          addSongsToPlaylist(targetPlaylistId, allSongIds);
        }
        var msg = '导入完成！共 ' + total + ' 首';
        if (localSkipped > 0) msg += '，本地已存在 ' + localSkipped + ' 首';
        var newCount = allSongIds.length - localSkipped;
        if (newCount > 0) msg += '，新导入 ' + newCount + ' 首';
        if (failed.length > 0) msg += '，' + failed.length + ' 首未匹配';
        showToast(msg);
        tpSelectedSongs = [];
        updateTpSelectedCount();
        _tpImportState = null;
      }

      var targetPlaylistId = playlistId;
      if (playlistId === 'new') {
        var defaultName = (songs[0] && songs[0].name) ? songs[0].name : '三方歌单导入';
        var newName = document.getElementById('playlist-new-name').value.trim() || defaultName;
        if (importBtn) importBtn.textContent = '创建歌单...';
        var createXhr = new XMLHttpRequest();
        createXhr.open('POST', songloftApiUrl('/api/v1/playlists'), true);
        createXhr.setRequestHeader('Accept', 'application/json');
        createXhr.setRequestHeader('Content-Type', 'application/json');
        createXhr.onload = function () {
          try {
            var pl = JSON.parse(createXhr.responseText);
            if (createXhr.status === 201 && pl.id) {
              targetPlaylistId = pl.id;
              finish();
            } else {
              if (importBtn) { importBtn.disabled = false; importBtn.textContent = '批量导入'; }
              sourceButtons.forEach(function (b) { if (b) { b.disabled = false; b.textContent = '导入'; } });
              showToast('创建歌单失败', true);
            }
          } catch (e) {
            if (importBtn) { importBtn.disabled = false; importBtn.textContent = '批量导入'; }
            showToast('创建歌单失败', true);
          }
        };
        createXhr.onerror = function () {
          if (importBtn) { importBtn.disabled = false; importBtn.textContent = '批量导入'; }
          showToast('创建歌单失败', true);
        };
        createXhr.send(JSON.stringify({ name: newName, type: 'normal' }));
      } else {
        finish();
      }
    }

    // 逐首：先匹配 → 匹配到本地直接记 ID → 匹配到插件走 remote 导入 → 否则记失败
    function processOne(i) {
      if (i >= total) { onComplete(); return; }
      var song = songs[i];
      var btn = sourceButtons[i] || null;
      setBtnText();
      matchTpSong(song).then(function (match) {
        done++;
        if (!match || !match.matched) {
          failed.push(song);
          if (btn) { btn.disabled = false; btn.textContent = '无资源'; btn.classList.remove('btn-imported'); }
          processOne(i + 1);
          return;
        }
        matched.push({ song: song, match: match });
        // 本地已存在：跳过创建，但需加入歌单（含新建歌单，finish 时 targetPlaylistId 已确定）
        if (match.source === 'local' && match.local_song_id) {
          localSkipped++;
          localMatched++;
          allSongIds.push(match.local_song_id);
          if (btn) { btn.disabled = false; btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
          if (importBtn) importBtn.textContent = '导入中 ' + done + '/' + total;
          processOne(i + 1);
          return;
        }
        if (match.source === 'plugin') pluginMatched++;
        else localMatched++;
        // 需要创建歌曲
        var item = match.source_data || { platform: 'unknown', id: '', title: match.title, artist: match.artist };
        var payload = [{
          title: match.title || song.name || '',
          artist: Array.isArray(match.artist) ? match.artist.join(', ') : (match.artist || song.singer || ''),
          album: match.album || '',
          cover_url: match.cover_url || '',
          url: '',
          duration: normalizeDuration(match.duration || 0),
          dedup_key: (item.platform && item.id) ? (item.platform + ':' + item.id) : '',
          plugin_entry_path: 'musicfree-adapter',
          source_data: JSON.stringify(item),
        }];
        if (btn) btn.textContent = '导入中...';
        if (importBtn) importBtn.textContent = '导入中 ' + done + '/' + total;
        ajax('POST', '/lyric', { musicItem: item }, function (err, lrcData) {
          if (!err && lrcData && lrcData.rawLrc) payload[0].lyric = lrcData.rawLrc;
          var xhr = new XMLHttpRequest();
          xhr.open('POST', songloftApiUrl('/api/v1/songs/remote'), true);
          xhr.setRequestHeader('Accept', 'application/json');
          xhr.setRequestHeader('Content-Type', 'application/json');
          xhr.onload = function () {
            try {
              var r = JSON.parse(xhr.responseText);
              if (xhr.status === 201 && r.songs) r.songs.forEach(function (s) { allSongIds.push(s.id); });
              if (btn) { btn.disabled = false; btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
            } catch (e) {
              if (btn) { btn.disabled = false; btn.textContent = '导入'; }
            }
            processOne(i + 1);
          };
          xhr.onerror = function () {
            if (btn) { btn.disabled = false; btn.textContent = '导入'; }
            processOne(i + 1);
          };
          xhr.send(JSON.stringify(payload));
        });
      }).catch(function () {
        done++;
        failed.push(song);
        if (btn) { btn.disabled = false; btn.textContent = '失效'; }
        processOne(i + 1);
      });
    }

    processOne(0);
  }

  // 播放三方歌单歌曲：匹配后通过全局 gp-audio 播放，复用底部播放器 UI
  window.playTpSong = async function (idx, btn) {
    var song = tpSongs[idx];
    if (!song) return;
    window._tpSongs = tpSongs;
    btn.textContent = '搜索中...'; btn.disabled = true;
    player.classList.add('active');
    gpTitle.textContent = song.name || '未知';
    gpArtist.textContent = song.singer || '';
    setBarCover(song.cover || '');
    applyLyric([], '');
    updateLyricPageMeta();
    // 清除其他页面的行高亮，高亮当前行
    var prev = document.querySelector('.row-playing');
    if (prev) prev.classList.remove('row-playing');
    var tpRow = document.getElementById('tp-row-' + idx);
    if (tpRow) tpRow.classList.add('row-playing');
    try {
      var match = await matchTpSong(song);
      if (!match || !match.matched) {
        btn.textContent = '无资源'; btn.disabled = false;
        console.warn('[player] no playable resource for', song.name);
        return;
      }
      // 构造标准 musicItem，追加到 lastResults 以支持上一首/下一首切换
      // 本地匹配且 source_data 有效（带插件 platform/id）→ 走 resolveAndPlay（通过插件 getMediaSource 解析）
      // 本地匹配但无有效 source_data、或插件匹配后需通过 external 搜索 → 走 external/search 获取直链
      var srcItem = match.source_data;
      var canResolve = (match.source !== 'local' || match.playable !== false) && srcItem && srcItem.platform && srcItem.id && srcItem.platform !== 'local';
      var playItem;
      if (canResolve) {
        playItem = {
          platform: srcItem.platform,
          id: srcItem.id,
          title: match.title || song.name || srcItem.title || '未知',
          artist: match.artist || song.singer || srcItem.artist || '',
          artwork: match.cover_url || srcItem.artwork || '',
          album: match.album || srcItem.album || '',
          qualities: srcItem.qualities
        };
        lastResults = [playItem];
        currentIdx = 0;
        btn.textContent = '播放'; btn.disabled = false;
        resolveAndPlay(playItem, defaultQuality);
        return;
      }
      // 无有效插件 source_data：走 external/search 获取直链
      var keyword = (match.title || '') + ' ' + (match.artist || '');
      var resp = await fetch(apiUrl('/external/search'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword: keyword.trim(), hint: { title: match.title, artist: match.artist, duration: match.duration } }) });
      var data = await resp.json();
      if (data.code !== 0 || !data.data || !data.data.url) {
        btn.textContent = '无资源'; btn.disabled = false;
        console.warn('[player] external search returned no url for', keyword);
        return;
      }
      playItem = {
        platform: data.data.platform || 'external',
        id: data.data.id || ('tp-' + idx),
        title: data.data.title || match.title || song.name,
        artist: data.data.artist || match.artist || song.singer,
        artwork: data.data.artwork || match.cover_url || '',
        album: data.data.album || match.album || ''
      };
      gpTitle.textContent = playItem.title;
      gpArtist.textContent = playItem.artist;
      if (playItem.artwork) setBarCover(playItem.artwork);
      else if (match.cover_url) setBarCover(hostCoverFor(match));
      gpAudio.src = data.data.url;
      var p2 = gpAudio.play();
      if (p2 && p2.catch) { p2.catch(function () { /* 自动播放被拦截时保持静默 */ }); }
      btn.textContent = '播放中'; btn.disabled = false;
      // 直链不支持重解析，记录当前项供显示用
      lastResults = [playItem];
      currentIdx = 0;
      // 尝试获取歌词（本地匹配的歌曲可能通过 source_data 查到歌词）
      if (srcItem && srcItem.platform && srcItem.id) {
        fetchLyric(srcItem, newLyricToken());
      }
    } catch (e) {
      btn.textContent = '失效'; btn.disabled = false;
      console.warn('[player] play third-party song failed:', e);
    }
  };

  // 匹配单曲（先本地再插件）
  async function matchTpSong(song) {
    var cacheKey = (song.name || '') + '|' + (song.singer || '');
    if (_tpMatchCache[cacheKey]) return _tpMatchCache[cacheKey];
    try {
      var resp = await fetch(apiUrl('/api/third-party/match'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: song.name || '', singer: song.singer || '' }) });
      var data = await resp.json();
      if (data.matched) data.songName = song.name;
      _tpMatchCache[cacheKey] = data;
      return data;
    } catch { return null; }
  }

  function updateTpSelectedCount() {
    // 同步选中状态到复选框
    var cbs = document.querySelectorAll('.tp-song-cb');
    var checkedCount = 0;
    cbs.forEach(function (cb) {
      var idx = parseInt(cb.getAttribute('data-idx'), 10);
      var song = tpSongs[idx];
      var isSelected = tpSelectedSongs.indexOf(song) !== -1;
      cb.checked = isSelected;
      if (isSelected) checkedCount++;
    });
    var allCb = document.getElementById('tp-select-all-header');
    if (allCb) allCb.checked = cbs.length > 0 && checkedCount === cbs.length;
    var btn = document.getElementById('tp-batch-import-btn');
    if (btn) btn.textContent = checkedCount > 0 ? ('批量导入 (' + checkedCount + ')') : '批量导入';
  }

  // 页面初始化时加载首页热门歌曲（所有 DOM 变量和函数均已定义完成后执行）
  searchResultsWrap.style.display = 'none';
  loadHotSongs();
})();