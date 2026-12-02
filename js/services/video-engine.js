var VideoEngine = (function () {
  var HARD_FAIL_STATUS_CODES = [400, 401, 410, 451];
  var TRANSIENT_STATUS_CODES = [403, 404, 429, 500, 502, 503, 504];
  var TRANSIENT_RETRY_DELAYS = [1000, 2000, 3000, 4000, 5000];
  var MAX_NETWORK_RETRIES = 4;
  var MAX_NATIVE_SRC_RETRIES = 5;
  var MAX_MEDIA_RECOVERIES = 2;
  var SWITCH_SETTLE_DELAY_MS = 300;
  var NATIVE_STARTUP_TIMEOUT_MS = 18000;
  var HLS_STARTUP_TIMEOUT_MS = 18000;
  var hls = null;
  var video = null;
  var stateChangeHandler = null;
  var errorHandler = null;
  var loadingHandler = null;
  var retryTimer = null;
  var loadTimer = null;
  var startupTimer = null;
  var networkRetries = 0;
  var nativeSrcRetries = 0;
  var mediaRecoveries = 0;
  var startupTimeouts = 0;
  var generation = 0;
  var currentUrl = null;
  var activePlaybackUrl = null;
  var usingNativeHls = false;
  var usingXtreamTs = false;
  var triedTsFallback = false;
  var triedHlsFallback = false;
  var resumeAtLiveEdge = false;
  var hasReportedError = false;
  var isClearingSource = false;

  function isCurrent(token) {
    return token === generation;
  }

  function clearRetryTimer() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function clearLoadTimer() {
    if (loadTimer) {
      clearTimeout(loadTimer);
      loadTimer = null;
    }
  }

  function clearStartupTimer() {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
  }

  function scheduleStartupTimeout(token, timeoutMs, isNative) {
    clearStartupTimer();
    startupTimer = setTimeout(function () {
      startupTimer = null;
      if (!isCurrent(token) || !currentUrl || hasReportedError) return;
      console.warn("Playback startup timed out (" + (isNative ? "native" : "hls.js") + ")");

      if (usingXtreamTs && currentUrl && !triedTsFallback) {
        triedTsFallback = true;
        usingXtreamTs = false;
        startupTimeouts = 0;
        clearVideoSource();
        startNativePlayback(currentUrl, token);
        return;
      }

      if (isNative && isM3u8(currentUrl) && !triedHlsFallback && canUseHlsJs()) {
        triedHlsFallback = true;
        startupTimeouts = 0;
        notifyLoading(true, "Probando modo compatible...");
        startHlsPlayback(currentUrl, token);
        return;
      }

      if (startupTimeouts < 1) {
        startupTimeouts += 1;
        notifyLoading(true, "Reconectando canal...");
        if (isNative) {
          clearVideoSource();
          startNativePlayback(activePlaybackUrl || currentUrl, token);
        } else if (hls) {
          startHlsPlayback(currentUrl, token);
        }
        return;
      }

      reportError("No se pudo reproducir este canal.");
    }, timeoutMs);
  }

  function notifyLoading(loading, message) {
    if (loadingHandler) loadingHandler(!!loading, message || "");
  }

  function handlePlaybackStarted() {
    clearStartupTimer();
    networkRetries = 0;
    nativeSrcRetries = 0;
    mediaRecoveries = 0;
    startupTimeouts = 0;
    notifyLoading(false);
  }

  function handleTimeUpdate() {
    if (video && video.currentTime > 0 && startupTimer) {
      handlePlaybackStarted();
    }
  }

  function resizeVideo() {
    if (!video) return;
    video.style.width = window.innerWidth + "px";
    video.style.height = window.innerHeight + "px";
  }

  function notifyStateChange() {
    if (stateChangeHandler) stateChangeHandler(getState());
  }

  function reportError(message) {
    if (hasReportedError) return;
    hasReportedError = true;
    clearRetryTimer();
    clearLoadTimer();
    clearStartupTimer();
    notifyLoading(false);
    if (hls) {
      hls.destroy();
      hls = null;
    }
    if (errorHandler) errorHandler(message);
  }

  function isWebOS() {
    var userAgent = (navigator.userAgent || "").toLowerCase();
    return userAgent.indexOf("web0s") !== -1 ||
      userAgent.indexOf("webos") !== -1 ||
      typeof window.PalmSystem !== "undefined";
  }

  function isRealWebOS() {
    var userAgent = (navigator.userAgent || "").toLowerCase();
    var isSimulator = userAgent.indexOf("electron") !== -1 ||
      userAgent.indexOf("simulator") !== -1;
    return isWebOS() && !isSimulator;
  }

  function toXtreamTsUrl(url) {
    if (!url) return null;
    if (/\/live\/[^/]+\/[^/]+\/\d+\.m3u8(?:[?#]|$)/i.test(url)) {
      return url.replace(/\.m3u8(?=[?#]|$)/i, ".ts");
    }
    return null;
  }

  function isM3u8(url) {
    return /\.m3u8(?:[?#]|$)/i.test(url);
  }

  function supportsNativeHls() {
    return isWebOS() || !!(
      video &&
      video.canPlayType &&
      video.canPlayType("application/vnd.apple.mpegurl")
    );
  }

  function canUseHlsJs() {
    return !!(window.Hls && Hls.isSupported());
  }

  function playVideo(token) {
    if (!video || !isCurrent(token)) return;
    try {
      var playResult = video.play();
      if (playResult && typeof playResult.catch === "function") {
        playResult.catch(function (error) {
          if (isCurrent(token)) console.warn("Playback start was blocked:", error);
        });
      }
    } catch (error) {
      console.warn("Playback start failed:", error);
    }
  }

  function clearVideoSource() {
    if (!video) return;
    isClearingSource = true;
    try {
      video.pause();
      if (video.hasAttribute("src")) {
        video.removeAttribute("src");
      }
      video.load();
    } finally {
      isClearingSource = false;
    }
  }

  function retryDelay(retryNumber) {
    return Math.min(800 * Math.pow(2, retryNumber - 1), 3200);
  }

  function scheduleNativeRetry(token) {
    if (networkRetries >= MAX_NETWORK_RETRIES) {
      if (usingXtreamTs && currentUrl && !triedTsFallback) {
        triedTsFallback = true;
        usingXtreamTs = false;
        networkRetries = 0;
        clearVideoSource();
        startNativePlayback(currentUrl, token);
        return;
      }
      reportError("No se pudo reproducir este canal.");
      return;
    }

    networkRetries += 1;
    clearStartupTimer();
    clearRetryTimer();
    retryTimer = setTimeout(function () {
      retryTimer = null;
      if (!isCurrent(token) || !currentUrl) return;
      clearVideoSource();
      startNativePlayback(activePlaybackUrl || currentUrl, token);
    }, retryDelay(networkRetries));
  }

  function handleNativeError() {
    if (isClearingSource || hls) return;
    if (!currentUrl || !video || !video.getAttribute("src")) return;
    var token = generation;
    var error = video && video.error;
    var code = error ? error.code : 0;
    if (code === 0 || code === 1) return;
    console.error("Native playback error:", code);

    if (code === 2 || code === 3) {
      scheduleNativeRetry(token);
      return;
    }

    if (code === 4) {
      if (usingXtreamTs && currentUrl && !triedTsFallback) {
        triedTsFallback = true;
        usingXtreamTs = false;
        nativeSrcRetries = 0;
        clearStartupTimer();
        clearRetryTimer();
        clearVideoSource();
        startNativePlayback(currentUrl, token);
        return;
      }

      var hasNativeHlsSupport = !!(
        video &&
        video.canPlayType &&
        video.canPlayType("application/vnd.apple.mpegurl")
      );

      if (
        isM3u8(currentUrl) &&
        usingNativeHls &&
        !hasNativeHlsSupport &&
        !triedHlsFallback &&
        canUseHlsJs()
      ) {
        triedHlsFallback = true;
        clearStartupTimer();
        clearRetryTimer();
        startHlsPlayback(currentUrl, token);
        return;
      }

      if (nativeSrcRetries < MAX_NATIVE_SRC_RETRIES) {
        var waitMs = TRANSIENT_RETRY_DELAYS[nativeSrcRetries] || retryDelay(nativeSrcRetries + 1);
        nativeSrcRetries += 1;
        clearStartupTimer();
        clearRetryTimer();
        retryTimer = setTimeout(function () {
          retryTimer = null;
          if (!isCurrent(token) || !currentUrl) return;
          clearVideoSource();
          startNativePlayback(activePlaybackUrl || currentUrl, token);
        }, waitMs);
        return;
      }

      if (
        isM3u8(currentUrl) &&
        usingNativeHls &&
        !triedHlsFallback &&
        canUseHlsJs()
      ) {
        triedHlsFallback = true;
        clearStartupTimer();
        clearRetryTimer();
        startHlsPlayback(currentUrl, token);
        return;
      }
    }

    reportError("No se pudo reproducir este canal.");
  }

  function startNativePlayback(url, token) {
    if (!video || !isCurrent(token)) return;
    activePlaybackUrl = url;
    usingNativeHls = isM3u8(url);
    video.src = url;
    video.load();
    playVideo(token);
    scheduleStartupTimeout(token, NATIVE_STARTUP_TIMEOUT_MS, true);
  }

  function handleHlsError(event, data, token, instance) {
    if (!isCurrent(token) || !data.fatal || hls !== instance) return;

    var statusCode = data.response && data.response.code;
    console.error("Fatal HLS error:", data.type, data.details, statusCode || "");

    if (statusCode && HARD_FAIL_STATUS_CODES.indexOf(statusCode) !== -1) {
      reportError("No se pudo reproducir este canal.");
      return;
    }

    if (statusCode && TRANSIENT_STATUS_CODES.indexOf(statusCode) !== -1) {
      if (networkRetries >= TRANSIENT_RETRY_DELAYS.length) {
        reportError("No se pudo reproducir este canal.");
        return;
      }
      var delay = TRANSIENT_RETRY_DELAYS[networkRetries];
      networkRetries += 1;
      notifyLoading(true, "Reconectando canal...");
      clearStartupTimer();
      clearRetryTimer();
      retryTimer = setTimeout(function () {
        retryTimer = null;
        if (isCurrent(token) && hls === instance) {
          instance.loadSource(currentUrl);
          instance.startLoad();
          scheduleStartupTimeout(token, HLS_STARTUP_TIMEOUT_MS, false);
        }
      }, delay);
      return;
    }

    if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
      if (networkRetries >= MAX_NETWORK_RETRIES) {
        reportError("No se pudo reproducir este canal.");
        return;
      }
      networkRetries += 1;
      clearRetryTimer();
      retryTimer = setTimeout(function () {
        retryTimer = null;
        if (isCurrent(token) && hls === instance) instance.startLoad();
      }, retryDelay(networkRetries));
      return;
    }

    if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
      if (mediaRecoveries < MAX_MEDIA_RECOVERIES) {
        mediaRecoveries += 1;
        instance.recoverMediaError();
        return;
      }
    }

    reportError("No se pudo reproducir este canal.");
  }

  function startHlsPlayback(url, token) {
    if (!video || !isCurrent(token) || !canUseHlsJs()) return;
    if (hls) {
      hls.destroy();
      hls = null;
    }

    usingNativeHls = false;
    networkRetries = 0;
    mediaRecoveries = 0;
    clearVideoSource();

    var instance = new Hls({
      enableWorker: false,
      lowLatencyMode: false,
      liveSyncDurationCount: 2,
      maxBufferLength: 15,
      maxMaxBufferLength: 30,
      backBufferLength: 20,
      startFragPrefetch: true,
      manifestLoadingMaxRetry: 3,
      manifestLoadingRetryDelay: 800,
      levelLoadingMaxRetry: 3,
      fragLoadingMaxRetry: 4
    });
    hls = instance;
    instance.loadSource(url);
    instance.attachMedia(video);
    instance.on(Hls.Events.MANIFEST_PARSED, function () {
      if (isCurrent(token) && hls === instance) playVideo(token);
    });
    instance.on(Hls.Events.ERROR, function (event, data) {
      handleHlsError(event, data, token, instance);
    });
    scheduleStartupTimeout(token, HLS_STARTUP_TIMEOUT_MS, false);
  }

  function isLiveStream() {
    if (hls && typeof hls.liveSyncPosition === "number" &&
      isFinite(hls.liveSyncPosition)) return true;
    if (!video) return false;
    if (video.duration === Infinity) return true;
    if (video.seekable && video.seekable.length) {
      var lastRange = video.seekable.length - 1;
      return video.seekable.start(lastRange) > 0.5 ||
        video.duration > video.seekable.end(lastRange) + 10;
    }
    return false;
  }

  function seekToLiveEdge() {
    if (!video) return;

    var target = null;
    if (hls && typeof hls.liveSyncPosition === "number" &&
      isFinite(hls.liveSyncPosition)) {
      target = hls.liveSyncPosition;
    } else if (video.seekable && video.seekable.length) {
      var lastRange = video.seekable.length - 1;
      target = Math.max(
        video.seekable.start(lastRange),
        video.seekable.end(lastRange) - 2
      );
    }

    if (target === null) return;
    try {
      video.currentTime = target;
    } catch (error) {
      console.warn("Could not seek to the live edge:", error);
    }
  }

  function getCurrentTime() {
    return video ? video.currentTime : 0;
  }

  function getDuration() {
    return video && video.duration || 0;
  }

  function isPlaying() {
    return !!video && !video.paused;
  }

  function isMuted() {
    return !!video && video.muted;
  }

  function getVolume() {
    return video ? video.volume : 0.5;
  }

  function getState() {
    return {
      playing: isPlaying(),
      muted: isMuted(),
      volume: getVolume(),
      currentTime: getCurrentTime(),
      duration: getDuration()
    };
  }

  function resetCurrentPlayback() {
    generation += 1;
    clearRetryTimer();
    clearLoadTimer();
    clearStartupTimer();
    currentUrl = null;
    activePlaybackUrl = null;
    usingNativeHls = false;
    usingXtreamTs = false;
    resumeAtLiveEdge = false;
    hasReportedError = false;
    if (hls) {
      hls.destroy();
      hls = null;
    }
    clearVideoSource();
  }

  function detachVideo() {
    if (!video) return;
    video.removeEventListener("play", notifyStateChange);
    video.removeEventListener("playing", handlePlaybackStarted);
    video.removeEventListener("loadeddata", handlePlaybackStarted);
    video.removeEventListener("canplay", handlePlaybackStarted);
    video.removeEventListener("timeupdate", handleTimeUpdate);
    video.removeEventListener("pause", notifyStateChange);
    video.removeEventListener("volumechange", notifyStateChange);
    video.removeEventListener("error", handleNativeError);
    clearVideoSource();
    window.removeEventListener("resize", resizeVideo);
    video = null;
  }

  return {
    init: function (element) {
      if (video && video === element) {
        resizeVideo();
        return;
      }
      if (video && video !== element) detachVideo();
      video = element;
      if (!video) return;
      video.addEventListener("play", notifyStateChange);
      video.addEventListener("playing", handlePlaybackStarted);
      video.addEventListener("loadeddata", handlePlaybackStarted);
      video.addEventListener("canplay", handlePlaybackStarted);
      video.addEventListener("timeupdate", handleTimeUpdate);
      video.addEventListener("pause", notifyStateChange);
      video.addEventListener("volumechange", notifyStateChange);
      video.addEventListener("error", handleNativeError);
      resizeVideo();
      window.addEventListener("resize", resizeVideo);
    },

    load: function (url) {
      var hadActivePlayback = !!(
        currentUrl ||
        hls ||
        loadTimer ||
        (video && video.getAttribute("src"))
      );
      resetCurrentPlayback();
      networkRetries = 0;
      nativeSrcRetries = 0;
      mediaRecoveries = 0;
      startupTimeouts = 0;
      triedTsFallback = false;
      triedHlsFallback = false;
      if (!video) {
        console.error("VideoEngine is not initialized");
        return;
      }

      currentUrl = url;
      var token = generation;
      requestAnimationFrame(resizeVideo);
      notifyLoading(true, hadActivePlayback ? "Cambiando de canal..." : "Cargando canal...");

      function beginPlayback() {
        if (!isCurrent(token) || !video) return;
        var tsUrl = isRealWebOS() ? toXtreamTsUrl(url) : null;
        if (tsUrl) {
          usingXtreamTs = true;
          startNativePlayback(tsUrl, token);
          return;
        }
        if (isM3u8(url) && supportsNativeHls()) {
          startNativePlayback(url, token);
        } else if (isM3u8(url) && canUseHlsJs()) {
          startHlsPlayback(url, token);
        } else if (isM3u8(url)) {
          console.error("HLS playback is not supported on this device");
          reportError("Este dispositivo no soporta reproducción HLS.");
        } else {
          startNativePlayback(url, token);
        }
      }

      if (hadActivePlayback) {
        loadTimer = setTimeout(function () {
          loadTimer = null;
          beginPlayback();
        }, SWITCH_SETTLE_DELAY_MS);
      } else {
        beginPlayback();
      }
    },

    destroy: function (preserveHandlers) {
      resetCurrentPlayback();
      notifyLoading(false);
      if (!preserveHandlers) {
        detachVideo();
        stateChangeHandler = null;
        errorHandler = null;
        loadingHandler = null;
      }
    },

    togglePlay: function () {
      if (!video) return;
      if (video.paused) {
        if (resumeAtLiveEdge) seekToLiveEdge();
        resumeAtLiveEdge = false;
        playVideo(generation);
      } else {
        resumeAtLiveEdge = isLiveStream();
        video.pause();
      }
    },

    toggleMute: function () {
      if (video) video.muted = !video.muted;
    },

    setVolume: function (volume) {
      if (video) video.volume = Math.max(0, Math.min(1, volume));
    },

    getVolume: getVolume,
    seek: function (time) {
      if (video) video.currentTime = time;
    },
    getCurrentTime: getCurrentTime,
    getDuration: getDuration,
    isPlaying: isPlaying,
    isMuted: isMuted,
    getState: getState,
    onStateChange: function (handler) {
      stateChangeHandler = handler;
    },
    onError: function (handler) {
      errorHandler = handler;
    },
    onLoading: function (handler) {
      loadingHandler = handler;
    },
    isWebOS: isWebOS,
    isRealWebOS: isRealWebOS,
    toXtreamTsUrl: toXtreamTsUrl
  };
})();
