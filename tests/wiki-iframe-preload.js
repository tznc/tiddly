/* Runs at the start of the wiki iframe <head> in Vitest (before TiddlyWiki). */
window.__TW_WIKI_IFRAME_PRELOAD__ = true;

(function stubJdomScrollInWikiIframe() {
  function noop() {}
  window.scrollTo = noop;
  window.scrollBy = noop;
  if (
    window.HTMLElement &&
    window.HTMLElement.prototype &&
    typeof window.HTMLElement.prototype.scrollIntoView !== "function"
  ) {
    window.HTMLElement.prototype.scrollIntoView = noop;
  }
})();

(function stubDialogApis() {
  window.confirm = function () {
    return true;
  };
})();

(function stubResizeObserver() {
  if (typeof window.ResizeObserver === "function") {
    return;
  }
  window.ResizeObserver = function ResizeObserver() {};
  window.ResizeObserver.prototype.observe = function () {};
  window.ResizeObserver.prototype.unobserve = function () {};
  window.ResizeObserver.prototype.disconnect = function () {};
})();

(function installWebStorageShimForOpaqueOrigin() {
  try {
    window.localStorage.getItem("__tiddly_iframe_preload_probe__");
    window.sessionStorage.getItem("__tiddly_iframe_preload_probe__");
    return;
  } catch (_err) {
    // jsdom `file:` documents throw SecurityError on any Storage access.
  }
  function createMemoryStorage() {
    var data = Object.create(null);
    var mock = {
      getItem: function (key) {
        var k = String(key);
        return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null;
      },
      setItem: function (key, value) {
        data[String(key)] = String(value);
      },
      removeItem: function (key) {
        delete data[String(key)];
      },
      clear: function () {
        data = Object.create(null);
      },
      key: function (index) {
        var keys = Object.keys(data);
        var i = Number(index);
        return i >= 0 && i < keys.length ? keys[i] : null;
      },
    };
    Object.defineProperty(mock, "length", {
      get: function () {
        return Object.keys(data).length;
      },
    });
    return mock;
  }
  Object.defineProperty(window, "localStorage", {
    value: createMemoryStorage(),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, "sessionStorage", {
    value: createMemoryStorage(),
    configurable: true,
    writable: true,
  });
})();

if (typeof window.matchMedia !== "function") {
  window.matchMedia = function () {
    return {
      matches: false,
      media: "",
      addListener: function () {},
      removeListener: function () {},
      addEventListener: function () {},
      removeEventListener: function () {},
      dispatchEvent: function () {
        return false;
      },
    };
  };
}

if (typeof window.CSS === "undefined" || typeof window.CSS.escape !== "function") {
  if (typeof window.CSS === "undefined") {
    window.CSS = {};
  }
  window.CSS.escape = function (value) {
    if (arguments.length === 0) {
      throw new TypeError("CSS.escape requires an argument.");
    }
    var string = String(value);
    var length = string.length;
    var index = -1;
    var codeUnit;
    var result = "";
    var firstCodeUnit = string.charCodeAt(0);
    while (++index < length) {
      codeUnit = string.charCodeAt(index);
      if (codeUnit === 0x0000) {
        result += "\uFFFD";
        continue;
      }
      if (
        (codeUnit >= 0x0001 && codeUnit <= 0x001f) ||
        codeUnit === 0x007f ||
        (index === 0 && codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
        (index === 1 &&
          codeUnit >= 0x0030 &&
          codeUnit <= 0x0039 &&
          firstCodeUnit === 0x002d)
      ) {
        result += "\\" + codeUnit.toString(16) + " ";
        continue;
      }
      if (index === 0 && length === 1 && codeUnit === 0x002d) {
        result += "\\" + string.charAt(index);
        continue;
      }
      if (
        codeUnit >= 0x0080 ||
        codeUnit === 0x002d ||
        codeUnit === 0x005f ||
        (codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
        (codeUnit >= 0x0041 && codeUnit <= 0x005a) ||
        (codeUnit >= 0x0061 && codeUnit <= 0x007a)
      ) {
        result += string.charAt(index);
        continue;
      }
      result += "\\" + string.charAt(index);
    }
    return result;
  };
}
