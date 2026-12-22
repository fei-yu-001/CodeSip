(function () {
  'use strict';
  if (window.top !== window) return;
  if (location.origin !== 'https://codesip-local.invalid') return;

  if (typeof AbortSignal !== 'undefined') {
    if (typeof AbortSignal.timeout !== 'function') {
      AbortSignal.timeout = function (milliseconds) {
        var controller = new AbortController();
        setTimeout(function () {
          var reason;
          try {
            reason = new DOMException('The operation timed out.', 'TimeoutError');
          } catch (error) {
            reason = new Error('The operation timed out.');
            reason.name = 'TimeoutError';
          }
          controller.abort(reason);
        }, milliseconds);
        return controller.signal;
      };
    }
    if (typeof AbortSignal.any !== 'function') {
      AbortSignal.any = function (signals) {
        var controller = new AbortController();
        var list = Array.prototype.slice.call(signals || []);
        for (var index = 0; index < list.length; index++) {
          var signal = list[index];
          if (!signal || typeof signal.aborted !== 'boolean') {
            throw new TypeError('AbortSignal.any requires AbortSignal instances');
          }
          if (signal.aborted) {
            controller.abort(signal.reason);
            return controller.signal;
          }
        }
        list.forEach(function (signal) {
          signal.addEventListener('abort', function () {
            controller.abort(signal.reason);
          }, { once: true });
        });
        return controller.signal;
      };
    }
  }

  var files = window.CodeSipNativeFiles;
  var storage = window.CodeSipNativeStorage;
  var qiqi = window.CodeSipNativeQiqi;
  var lan = window.CodeSipNativeLan;
  var ui = window.CodeSipNativeUi;

  if (files) {
    window.CodeSipFiles = {
      version: function () { try { return files.version(); } catch (e) { return 0; } },
      events: function () { try { return files.events(); } catch (e) { return false; } },
      snapshot: function () { try { return files.snapshot(); } catch (e) { return '{}'; } },
      read: function (id, offset) { try { return files.read(id, offset); } catch (e) { return ''; } },
      pendingImport: function () { try { return files.pendingImport(); } catch (e) { return ''; } },
      acknowledgeImport: function (id) {
        try { return files.acknowledgeImport(id); } catch (e) { return false; }
      },
      openLibrary: function (id) { try { return files.openLibrary(id); } catch (e) { return false; } },
      share: function (id) { try { return files.share(id); } catch (e) { return false; } },
      shareText: function (request) {
        try { return files.shareText(request); } catch (e) { return false; }
      },
      shareStatus: function () { try { return files.shareStatus(); } catch (e) { return ''; } },
      saveText: function (name, data) {
        try { return files.saveText(name, data); } catch (e) { return false; }
      },
      close: function () { try { return files.close(); } catch (e) { return false; } }
    };
  }

  if (storage) {
    window.CodeSipStorage = {
      version: function () { try { return storage.version(); } catch (e) { return 0; } },
      read: function (name) { try { return storage.read(name); } catch (e) { return ''; } },
      write: function (name, value) {
        try { return storage.write(name, value); } catch (e) { return false; }
      },
      remove: function (name) { try { return storage.remove(name); } catch (e) { return false; } },
      list: function () { try { return storage.list(); } catch (e) { return '[]'; } },
      listBlobs: function (scope) {
        try { return storage.listBlobs(scope); } catch (e) { return '[]'; }
      },
      writeBlob: function (name, offset, total, encoded) {
        try { return storage.writeBlob(name, offset, total, encoded); } catch (e) { return false; }
      },
      readBlob: function (name, offset, total) {
        try { return storage.readBlob(name, offset, total); } catch (e) { return ''; }
      }
    };
  }

  function eventChannel(nativeBridge, globalName, method) {
    var receivers = new Map();
    window[globalName] = function (raw) {
      try {
        var event = JSON.parse(raw);
        var receive = receivers.get(event.id);
        if (!receive) return;
        if (event.type === 'end' || event.type === 'error') receivers.delete(event.id);
        receive(raw);
      } catch (e) {
        /* Malformed native events are dropped. */
      }
    };
    return {
      version: function () { try { return nativeBridge.version(); } catch (e) { return 0; } },
      start: function (raw, receive) {
        try {
          var parsed = JSON.parse(raw);
          if (!parsed || typeof parsed.id !== 'string' || typeof receive !== 'function')
            return 'invalid';
          receivers.set(parsed.id, receive);
          var result = nativeBridge[method](raw);
          if (result !== 'ok') receivers.delete(parsed.id);
          return result;
        } catch (e) {
          return 'unavailable';
        }
      },
      cancel: function (id) {
        receivers.delete(id);
        try { nativeBridge.cancel(id); } catch (e) { /* Page may be closing. */ }
      },
      clear: function () { receivers.clear(); }
    };
  }

  if (qiqi) {
    var qiqiChannel = eventChannel(qiqi, '__codesipQiqiEvent', 'start');
    window.CodeSipQiqi = {
      version: qiqiChannel.version,
      start: qiqiChannel.start,
      cancel: qiqiChannel.cancel
    };
  }

  if (lan) {
    var lanChannel = eventChannel(lan, '__codesipLanEvent', 'request');
    window.CodeSipLan = {
      version: lanChannel.version,
      pair: function (raw) { try { return lan.pair(raw); } catch (e) { return false; } },
      unpair: function () {
        lanChannel.clear();
        try { lan.unpair(); } catch (e) { /* Page may be closing. */ }
      },
      cancelAll: function () {
        lanChannel.clear();
        try { lan.cancelAll(); } catch (e) { /* Page may be closing. */ }
      },
      request: lanChannel.start
    };
  }

  // The packaged WebView has no download manager UI. Page-generated blobs
  // (assistant configuration exports, Markdown backups) are handed to the system save picker.
  if (files && typeof document !== 'undefined' && document.addEventListener) {
    var encodeBytes = function (bytes) {
      var binary = '';
      for (var index = 0; index < bytes.length; index += 8192)
        binary += String.fromCharCode.apply(null, bytes.subarray(index, index + 8192));
      return btoa(binary);
    };
    var interceptBlobAnchor = function (anchor) {
      if (!anchor || typeof anchor.getAttribute !== 'function') return false;
      var href = anchor.getAttribute('href') || '';
      var name = anchor.getAttribute('download') || '';
      if (href.indexOf('blob:') !== 0 || !name) return false;
      fetch(href)
        .then(function (response) { return response.arrayBuffer(); })
        .then(function (buffer) {
          files.saveText(name, encodeBytes(new Uint8Array(buffer)));
        })
        .catch(function () {});
      return true;
    };
    document.addEventListener(
      'click',
      function (event) {
        var node = event.target;
        var anchor = node && node.closest ? node.closest('a[download]') : null;
        if (!interceptBlobAnchor(anchor)) return;
        event.preventDefault();
        event.stopPropagation();
      },
      true
    );
    var Anchor = window.HTMLAnchorElement || (typeof HTMLAnchorElement !== 'undefined' ? HTMLAnchorElement : null);
    if (Anchor && Anchor.prototype && typeof Anchor.prototype.click === 'function') {
      var nativeAnchorClick = Anchor.prototype.click;
      Anchor.prototype.click = function () {
        if (!this.isConnected && interceptBlobAnchor(this)) return;
        return nativeAnchorClick.apply(this, arguments);
      };
    }
  }

  if (ui && typeof document !== 'undefined' && document.documentElement) {
    var syncTheme = function () {
      try {
        ui.setTheme(document.documentElement.getAttribute('data-theme') || 'paper-light');
      } catch (e) {
        /* Page may be closing. */
      }
    };
    syncTheme();
    if (typeof MutationObserver !== 'undefined') {
      new MutationObserver(syncTheme).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
      });
    }
  }
})();
