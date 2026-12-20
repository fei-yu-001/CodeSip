(function () {
  'use strict';
  if (window.top !== window) return;
  var shellOrigin = window.__codesipShellOrigin;
  if (typeof shellOrigin !== 'string' || location.origin !== shellOrigin) return;
  window.__codesipPackagedApp = true;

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
  var CHUNK = 96 * 1024;
  var MAX_STORAGE_CHARS = 6 * 1024 * 1024;
  var TEXT_LIMIT = 2 * 1024 * 1024;
  var QIQI_RAW_CHARS = 1100000;
  var QIQI_RAW_BYTES = 4 * 1024 * 1024;
  var LAN_RAW_CHARS = 8 * 1024 * 1024 * 2 + 8192;
  var LAN_RAW_BYTES = 48 * 1024 * 1024;
  var READER_PATH = '/local-reader.html';

  // WKWebView has no synchronous JavaScript interface. prompt() blocks the
  // page until the native WKUIDelegate returns, giving the same contract as
  // Android's synchronous @JavascriptInterface bridge.
  function rpc(op, args) {
    try {
      var raw = window.prompt(PREFIX + JSON.stringify({ op: op, args: args || [] }));
      if (typeof raw !== 'string') return null;
      var response = JSON.parse(raw);
      if (!response || response.ok !== true) return null;
      return response.value;
    } catch (error) {
      return null;
    }
  }

  function encodeBytes(bytes) {
    var binary = '';
    for (var index = 0; index < bytes.length; index += 8192)
      binary += String.fromCharCode.apply(null, bytes.subarray(index, index + 8192));
    return btoa(binary);
  }

  function decodeBytes(encoded) {
    var binary = atob(encoded);
    var bytes = new Uint8Array(binary.length);
    for (var index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function sendChunks(chunkOp, endOp, bytes) {
    for (var offset = 0; offset < bytes.length; offset += CHUNK) {
      var encoded = encodeBytes(bytes.subarray(offset, Math.min(offset + CHUNK, bytes.length)));
      if (rpc(chunkOp, [offset, encoded]) !== true) return null;
    }
    return rpc(endOp, []);
  }

  function validBase64(encoded) {
    return (
      typeof encoded === 'string' &&
      encoded.length % 4 === 0 &&
      /^[A-Za-z0-9+/]*={0,2}$/.test(encoded)
    );
  }

  function base64ByteLength(encoded) {
    if (!validBase64(encoded)) return -1;
    if (encoded.length === 0) return 0;
    var padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
    return (encoded.length / 4) * 3 - padding;
  }

  function transferBase64(kind, name, data) {
    var byteLength = base64ByteLength(data);
    if (typeof name !== 'string' || byteLength < 0 || byteLength > TEXT_LIMIT) return false;
    if (rpc('files.' + kind + 'Begin', [name, byteLength]) !== true) return false;
    var bytes = 0;
    for (var offset = 0; offset < data.length; offset += (CHUNK / 3) * 4) {
      var part = data.slice(offset, offset + (CHUNK / 3) * 4);
      if (rpc('files.' + kind + 'Chunk', [bytes, part]) !== true) return false;
      bytes += (part.length / 4) * 3 - (part.endsWith('==') ? 2 : part.endsWith('=') ? 1 : 0);
    }
    return rpc('files.' + kind + 'End', []) === true;
  }

  var storage = {
    version: function () {
      var value = rpc('storage.version', []);
      return typeof value === 'number' ? value : 0;
    },
    read: function (name) {
      try {
        var size = rpc('storage.openRead', [name]);
        if (typeof size !== 'number' || size <= 0) return '';
        var bytes = new Uint8Array(size);
        var offset = 0;
        while (offset < size) {
          var length = Math.min(CHUNK, size - offset);
          var encoded = rpc('storage.readChunk', [name, offset, length]);
          if (typeof encoded !== 'string') return '';
          var chunk = decodeBytes(encoded);
          if (chunk.length !== length) return '';
          bytes.set(chunk, offset);
          offset += length;
        }
        var text = new TextDecoder().decode(bytes);
        return text.length <= MAX_STORAGE_CHARS ? text : '';
      } catch (error) {
        return '';
      }
    },
    write: function (name, value) {
      try {
        if (typeof name !== 'string' || typeof value !== 'string') return false;
        if (value.length === 0 || value.length > MAX_STORAGE_CHARS) return false;
        var bytes = new TextEncoder().encode(value);
        if (bytes.length === 0 || bytes.length > MAX_STORAGE_CHARS * 4) return false;
        if (rpc('storage.beginWrite', [name, bytes.length]) !== true) return false;
        for (var offset = 0; offset < bytes.length; offset += CHUNK) {
          var encoded = encodeBytes(bytes.subarray(offset, Math.min(offset + CHUNK, bytes.length)));
          if (rpc('storage.writeChunk', [offset, encoded]) !== true) {
            rpc('storage.abortWrite', []);
            return false;
          }
        }
        return rpc('storage.finishWrite', []) === true;
      } catch (error) {
        return false;
      }
    },
    remove: function (name) {
      return rpc('storage.remove', [name]) === true;
    },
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

  var files = {
    version: function () {
      var value = rpc('files.version', []);
      return typeof value === 'number' ? value : 0;
    },
    events: function () {
      return rpc('files.events', []) === true;
    },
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
    acknowledgeImport: function (id) {
      return rpc('files.acknowledgeImport', [id]) === true;
    },
    openLibrary: function (id) {
      return rpc('files.openLibrary', [id]) === true;
    },
    share: function (id) {
      return rpc('files.share', [id]) === true;
    },
    shareText: function (request) {
      try {
        if (typeof request !== 'string' || request.length > TEXT_LIMIT * 4 / 3 + 1024)
          return false;
        var parsed = JSON.parse(request);
        if (!parsed || typeof parsed.name !== 'string' || typeof parsed.data !== 'string')
          return false;
        return transferBase64('shareText', parsed.name, parsed.data);
      } catch (error) {
        return false;
      }
    },
    shareStatus: function () {
      var value = rpc('files.shareStatus', []);
      return typeof value === 'string' ? value : '';
    },
    saveText: function (name, data) {
      try {
        return transferBase64('saveText', name, data);
      } catch (error) {
        return false;
      }
    },
    close: function () {
      return rpc('files.close', []) === true;
    }
  };

  function eventChannel(globalName) {
    var receivers = new Map();
    window[globalName] = function (raw) {
      try {
        var event = JSON.parse(raw);
        var receive = receivers.get(event.id);
        if (!receive) return;
        if (event.type === 'end' || event.type === 'error') receivers.delete(event.id);
        receive(raw);
      } catch (error) {
        /* Malformed native events are dropped. */
      }
    };
    return receivers;
  }

  var qiqiReceivers = eventChannel('__codesipQiqiEvent');
  var qiqi = {
    version: function () {
      var value = rpc('qiqi.version', []);
      return typeof value === 'number' ? value : 0;
    },
    start: function (raw, receive) {
      try {
        var parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.id !== 'string' || typeof receive !== 'function')
          return 'invalid';
        if (typeof raw !== 'string' || raw.length > QIQI_RAW_CHARS) return 'invalid';
        var bytes = new TextEncoder().encode(raw);
        if (bytes.length > QIQI_RAW_BYTES) return 'invalid';
        qiqiReceivers.set(parsed.id, receive);
        var result = null;
        if (rpc('qiqi.beginStart', [bytes.length]) === true)
          result = sendChunks('qiqi.startChunk', 'qiqi.finishStart', bytes);
        if (typeof result !== 'string') result = 'unavailable';
        if (result !== 'ok') qiqiReceivers.delete(parsed.id);
        return result;
      } catch (error) {
        return 'unavailable';
      }
    },
    cancel: function (id) {
      qiqiReceivers.delete(id);
      try {
        rpc('qiqi.cancel', [id]);
      } catch (error) {
        /* Page may be closing. */
      }
    }
  };

  var lanReceivers = eventChannel('__codesipLanEvent');
  var lan = {
    version: function () {
      var value = rpc('lan.version', []);
      return typeof value === 'number' ? value : 0;
    },
    pair: function (raw) {
      return rpc('lan.pair', [raw]) === true;
    },
    unpair: function () {
      lanReceivers.clear();
      try {
        rpc('lan.unpair', []);
      } catch (error) {
        /* Page may be closing. */
      }
    },
    cancelAll: function () {
      lanReceivers.clear();
      try {
        rpc('lan.cancelAll', []);
      } catch (error) {
        /* Page may be closing. */
      }
    },
    request: function (raw, receive) {
      try {
        var parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.id !== 'string' || typeof receive !== 'function')
          return 'invalid';
        if (typeof raw !== 'string' || raw.length > LAN_RAW_CHARS) return 'invalid';
        var bytes = new TextEncoder().encode(raw);
        if (bytes.length > LAN_RAW_BYTES) return 'invalid';
        lanReceivers.set(parsed.id, receive);
        var result = null;
        if (rpc('lan.beginRequest', [bytes.length]) === true)
          result = sendChunks('lan.requestChunk', 'lan.finishRequest', bytes);
        if (typeof result !== 'string') result = 'unavailable';
        if (result !== 'ok') lanReceivers.delete(parsed.id);
        return result;
      } catch (error) {
        return 'unavailable';
      }
    }
  };

  var readerSurface = location.pathname === READER_PATH;
  window.CodeSipFiles = files;
  if (!readerSurface) {
    window.CodeSipStorage = storage;
    window.CodeSipQiqi = qiqi;
    window.CodeSipLan = lan;
  }

  // The packaged WebView has no download manager UI. Page-generated blobs
  // (assistant configuration exports) are handed to the system save picker.
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener(
      'click',
      function (event) {
        var node = event.target;
        var anchor = node && node.closest ? node.closest('a[download]') : null;
        if (!anchor) return;
        var href = anchor.getAttribute('href') || '';
        var name = anchor.getAttribute('download') || '';
        if (href.indexOf('blob:') !== 0 || !name) return;
        event.preventDefault();
        event.stopPropagation();
        fetch(href)
          .then(function (response) { return response.arrayBuffer(); })
          .then(function (buffer) {
            files.saveText(name, encodeBytes(new Uint8Array(buffer)));
          })
          .catch(function () {});
      },
      true
    );
  }

  if (!readerSurface && typeof document !== 'undefined' && document.documentElement) {
    var syncTheme = function () {
      try {
        rpc('ui.setTheme', [document.documentElement.getAttribute('data-theme') || 'paper-light']);
      } catch (error) {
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
