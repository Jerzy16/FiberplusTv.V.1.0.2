var LogoLoader = (function () {
  var MAX_ACTIVE_LOADS = 6;
  var LOAD_PACING_MS = 35;
  var retryDelays = [300, 2500];
  var queue = [];
  var activeLoads = 0;
  var lastLoadStartedAt = 0;
  var pumpTimer = null;
  var failedHosts = Object.create(null);
  var imageCache = Object.create(null);

  function now() {
    return Date.now ? Date.now() : new Date().getTime();
  }

  function getHost(url) {
    var match = /^https?:\/\/([^/?#]+)/i.exec(url || "");
    return match ? match[1].toLowerCase() : "";
  }

  function getProxyUrl(url) {
    return "https://imagecdn.app/v2/image/" + encodeURIComponent(url) + "?width=240";
  }

  function setMediaState(image, stateClass) {
    if (!image || !image.parentNode) return;
    image.parentNode.className = stateClass
      ? "channel-card-media " + stateClass
      : "channel-card-media";
  }

  function markLoaded(image) {
    setMediaState(image, "has-logo");
  }

  function pickNextIndex() {
    var viewportWidth = window.innerWidth || 1280;
    var center = viewportWidth / 2;
    var bestIndex = -1;
    var bestScore = Infinity;

    for (var i = queue.length - 1; i >= 0; i -= 1) {
      var item = queue[i];
      if (!item || !item.image || !document.body.contains(item.image)) {
        queue.splice(i, 1);
      }
    }

    for (var j = 0; j < queue.length; j += 1) {
      var card = queue[j].image.parentNode;
      if (!card || !card.getBoundingClientRect) {
        if (bestIndex === -1) bestIndex = j;
        continue;
      }
      var rect = card.getBoundingClientRect();
      var visible = rect.right > -160 && rect.left < viewportWidth + 160;
      var cardCenter = (rect.left + rect.right) / 2;
      var distance = Math.abs(cardCenter - center);
      var score = (visible ? 0 : 100000) + distance;
      if (score < bestScore) {
        bestScore = score;
        bestIndex = j;
      }
    }

    return bestIndex;
  }

  function pump() {
    if (pumpTimer || !queue.length || activeLoads >= MAX_ACTIVE_LOADS) return;

    var delay = LOAD_PACING_MS - (now() - lastLoadStartedAt);
    if (delay > 0) {
      pumpTimer = setTimeout(function () {
        pumpTimer = null;
        pump();
      }, delay);
      return;
    }

    var nextIndex = pickNextIndex();
    if (nextIndex === -1) return;

    var item = queue.splice(nextIndex, 1)[0];
    if (!item || !document.body.contains(item.image)) {
      pump();
      return;
    }

    load(item);
    pump();
  }

  function queueRetry(item, delay, prioritize) {
    setTimeout(function () {
      if (!document.body.contains(item.image)) {
        pump();
        return;
      }
      if (prioritize) queue.unshift(item);
      else queue.push(item);
      pump();
    }, delay);
  }

  function load(item) {
    var image = item.image;
    var source = item.source;
    var host = getHost(source);
    var tryOriginal = item.attempt === 0 && (failedHosts[host] || 0) < 3;
    var url = tryOriginal ? source : getProxyUrl(source);

    activeLoads += 1;
    lastLoadStartedAt = now();
    imageCache[source] = { status: "loading", url: url };
    setMediaState(image, "is-loading");

    try {
      image.referrerPolicy = "no-referrer";
    } catch (e) {}

    image.onload = function () {
      image.onload = null;
      image.onerror = null;
      activeLoads = Math.max(0, activeLoads - 1);
      imageCache[source] = { status: "loaded", url: url };
      if (tryOriginal) failedHosts[host] = 0;
      markLoaded(image);
      pump();
    };

    image.onerror = function () {
      image.onload = null;
      image.onerror = null;
      activeLoads = Math.max(0, activeLoads - 1);
      if (tryOriginal) failedHosts[host] = (failedHosts[host] || 0) + 1;

      var retryDelay = retryDelays[item.attempt];
      item.attempt += 1;
      if (typeof retryDelay === "number") {
        queueRetry(item, retryDelay, item.attempt === 1);
      } else {
        imageCache[source] = { status: "failed", url: null };
        setMediaState(image, "");
      }
      pump();
    };

    image.src = url;
  }

  function useCachedImage(image, source, cached) {
    if (cached.status === "failed") {
      setMediaState(image, "");
      return;
    }
    setMediaState(image, "is-loading");
    try {
      image.referrerPolicy = "no-referrer";
    } catch (e) {}

    image.onload = function () {
      image.onload = null;
      image.onerror = null;
      markLoaded(image);
    };
    image.onerror = function () {
      image.onload = null;
      image.onerror = null;
      if (imageCache[source] === cached) delete imageCache[source];
      image.logoQueued = false;
      setMediaState(image, "");
      enqueueImage(image);
    };
    image.src = cached.url;
    if (cached.status === "loaded" && image.complete && image.naturalWidth) {
      markLoaded(image);
    }
  }

  function enqueueImage(image) {
    if (image.logoQueued) return;
    var source = image.getAttribute("data-logo");
    if (!source) return;

    image.logoQueued = true;
    var cached = imageCache[source];
    if (cached) {
      useCachedImage(image, source, cached);
      return;
    }

    queue.push({ image: image, source: source, attempt: 0 });
  }

  function bindScrollPump(container) {
    if (!container || container._logoScrollBound) return;
    container._logoScrollBound = true;
    var scrollTimer = null;
    container.addEventListener("scroll", function () {
      if (scrollTimer) return;
      scrollTimer = setTimeout(function () {
        scrollTimer = null;
        pump();
      }, 60);
    }, { passive: true });
  }

  return {
    enqueue: function (container) {
      if (!container || !container.querySelectorAll) return;
      bindScrollPump(container);
      var images = container.querySelectorAll("img[data-logo]");
      for (var index = 0; index < images.length; index += 1) {
        enqueueImage(images[index]);
      }
      pump();
    }
  };
})();
