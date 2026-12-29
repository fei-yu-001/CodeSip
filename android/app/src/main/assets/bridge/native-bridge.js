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

  var PREFIX = '__codesip_bridge_v1__';
  var READER_PATH = '/local-reader.html';
  var messagePort = window.CodeSipNativeMessage;

  function rpc(op, args) {
    try {
      if (typeof window.prompt !== 'function') return null;
      var raw = window.prompt(PREFIX + JSON.stringify({ op: op, args: args || [] }));
      if (typeof raw !== 'string') return null;
      var response = JSON.parse(raw);
      if (!response || response.ok !== true) return null;
      return response.value;
    } catch (e) {
      return null;
    }
  }

  function post(op, args) {
    try {
      if (messagePort && typeof messagePort.postMessage === 'function') {
        messagePort.postMessage(JSON.stringify({ op: op, args: args || [] }));
        return;
      }
      rpc(op, args);
    } catch (e) {
      /* Page may be closing or bridge unavailable. */
    }
  }

  var files = {
    version: function () {
      var value = rpc('files.version', []);
      return typeof value === 'number' ? value : 0;
    },
    events: function () { return rpc('files.events', []) === true; },
    snapshot: function () {
      var value = rpc('files.snapshot', []);
      return typeof value === 'string' ? value : '{}';
    },
    read: function (id, offset) {
      var value = rpc('files.read', [id, offset]);
      return typeof value === 'string' ? value : '';
    },
    pendingImport: function () {
      var value = rpc('files.pendingImport', []);
      return typeof value === 'string' ? value : '';
    },
    acknowledgeImport: function (id) { return rpc('files.acknowledgeImport', [id]) === true; },
    openLibrary: function (id) { return rpc('files.openLibrary', [id]) === true; },
    share: function (id) { return rpc('files.share', [id]) === true; },
    shareText: function (request) { return rpc('files.shareText', [request]) === true; },
    shareStatus: function () {
      var value = rpc('files.shareStatus', []);
      return typeof value === 'string' ? value : '';
    },
    saveText: function (name, data) { return rpc('files.saveText', [name, data]) === true; },
    close: function () { return rpc('files.close', []) === true; }
  };

  var storage = {
    version: function () {
      var value = rpc('storage.version', []);
      return typeof value === 'number' ? value : 0;
    },
    read: function (name) {
      var value = rpc('storage.read', [name]);
      return typeof value === 'string' ? value : '';
    },
    write: function (name, value) { return rpc('storage.write', [name, value]) === true; },
    remove: function (name) { return rpc('storage.remove', [name]) === true; },
    list: function () {
      var value = rpc('storage.list', []);
      return typeof value === 'string' ? value : '[]';
    },
    listBlobs: function (scope) {
      var value = rpc('storage.listBlobs', [scope]);
      return typeof value === 'string' ? value : '[]';
    },
    writeBlob: function (name, offset, total, encoded) {
      return rpc('storage.writeBlob', [name, offset, total, encoded]) === true;
    },
    readBlob: function (name, offset, total) {
      var value = rpc('storage.readBlob', [name, offset, total]);
      return typeof value === 'string' ? value : '';
    }
  };

  function eventChannel(prefix, globalName, startOp) {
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
      version: function () {
        var value = rpc(prefix + '.version', []);
        return typeof value === 'number' ? value : 0;
      },
      start: function (raw, receive) {
        try {
          var parsed = JSON.parse(raw);
          if (!parsed || typeof parsed.id !== 'string' || typeof receive !== 'function')
            return 'invalid';
          receivers.set(parsed.id, receive);
          var result = rpc(startOp, [raw]);
          if (typeof result !== 'string') result = 'unavailable';
          if (result !== 'ok') receivers.delete(parsed.id);
          return result;
        } catch (e) {
          return 'unavailable';
        }
      },
      cancel: function (id) {
        receivers.delete(id);
        post(prefix + '.cancel', [id]);
      },
      clear: function () { receivers.clear(); }
    };
  }

  var readerSurface = location.pathname === READER_PATH;
  window.CodeSipFiles = files;

  if (!readerSurface) {
    window.CodeSipStorage = storage;

    var qiqiChannel = eventChannel('qiqi', '__codesipQiqiEvent', 'qiqi.start');
    window.CodeSipQiqi = {
      version: qiqiChannel.version,
      start: qiqiChannel.start,
      cancel: qiqiChannel.cancel
    };

    var lanChannel = eventChannel('lan', '__codesipLanEvent', 'lan.request');
    window.CodeSipLan = {
      version: lanChannel.version,
      pair: function (raw) { return rpc('lan.pair', [raw]) === true; },
      unpair: function () {
        lanChannel.clear();
        post('lan.unpair', []);
      },
      cancelAll: function () {
        lanChannel.clear();
        post('lan.cancelAll', []);
      },
      request: lanChannel.start
    };
  }

  // The packaged WebView has no download manager UI. Page-generated blobs
  // (assistant configuration exports, Markdown backups) are handed to the system save picker.
  if (typeof document !== 'undefined' && document.addEventListener) {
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

  if (!readerSurface && typeof document !== 'undefined' && document.documentElement) {
    var syncTheme = function () {
      post('ui.setTheme', [document.documentElement.getAttribute('data-theme') || 'paper-light']);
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
