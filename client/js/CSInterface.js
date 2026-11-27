/**
 * Lightweight Adobe CEP CSInterface bridge (AE 2020+ / CEP 9+)
 */
function CSInterface() {}

CSInterface.prototype.evalScript = function (script, callback) {
  if (window.__adobe_cep__) {
    window.__adobe_cep__.evalScript(script, callback || function () {});
  } else if (callback) {
    callback(JSON.stringify({ ok: false, msg: "CEP host not detected." }));
  }
};

CSInterface.prototype.getHostEnvironment = function () {
  if (window.__adobe_cep__) {
    try { return JSON.parse(window.__adobe_cep__.getHostEnvironment()); } catch (e) {}
  }
  return null;
};

CSInterface.prototype.addEventListener = function (type, listener, obj) {
  if (window.__adobe_cep__) {
    window.__adobe_cep__.addEventListener(type, listener, obj);
  }
};

CSInterface.prototype.setPanelFlyoutMenu = function (menu) {
  if (typeof menu !== "string") return;
  if (window.__adobe_cep__ && typeof window.__adobe_cep__.invokeSync === "function") {
    window.__adobe_cep__.invokeSync("setPanelFlyoutMenu", menu);
  }
};
