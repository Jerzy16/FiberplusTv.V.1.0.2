var HomePage = (function () {
  var previewHls = null;
  var previewUrl = null;
  var previewTimer = null;
  var previewGeneration = 0;
  var selectedIndex = 0;

  var BACKDROP_PALETTES = [
    ["rgba(220, 68, 55, 0.52)", "rgba(38, 18, 28, 0.85)"],
    ["rgba(37, 117, 252, 0.50)", "rgba(18, 28, 54, 0.88)"],
    ["rgba(234, 140, 28, 0.48)", "rgba(44, 28, 16, 0.88)"],
    ["rgba(16, 163, 127, 0.48)", "rgba(14, 36, 38, 0.88)"],
    ["rgba(139, 92, 246, 0.50)", "rgba(28, 20, 52, 0.88)"],
    ["rgba(14, 165, 233, 0.48)", "rgba(16, 32, 48, 0.88)"],
    ["rgba(236, 72, 153, 0.46)", "rgba(44, 18, 36, 0.88)"],
    ["rgba(202, 138, 4, 0.46)", "rgba(38, 30, 14, 0.88)"]
  ];

  function root() {
    return document.getElementById("home-page-body");
  }

  function rail() {
    return document.getElementById("stage-rail");
  }

  function hashString(str) {
    var hash = 0;
    var text = String(str || "");
    for (var i = 0; i < text.length; i += 1) {
      hash = ((hash << 5) - hash) + text.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash);
  }

  function paletteFor(channel) {
    var key = (channel && (channel.name || channel.url)) || "";
    return BACKDROP_PALETTES[hashString(key) % BACKDROP_PALETTES.length];
  }

  function stopPreview() {
    previewGeneration += 1;
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    if (previewHls) {
      previewHls.destroy();
      previewHls = null;
    }
    var video = document.getElementById("stage-video");
    if (video) {
      video.classList.remove("is-playing");
      video.onplaying = null;
      video.onloadeddata = null;
      video.oncanplay = null;
      video.onerror = null;
      video.pause();
      if (video.hasAttribute("src")) video.removeAttribute("src");
      video.load();
    }
    previewUrl = null;
  }

  function startPreviewHls(video, url, token) {
    if (!window.Hls || !Hls.isSupported() || token !== previewGeneration) return;
    if (previewHls) {
      previewHls.destroy();
      previewHls = null;
    }
    video.muted = true;
    video.volume = 0;
    video.pause();
    if (video.hasAttribute("src")) video.removeAttribute("src");
    video.load();

    var instance = new Hls({
      enableWorker: false,
      lowLatencyMode: false,
      liveSyncDurationCount: 2,
      maxBufferLength: 10,
      backBufferLength: 10,
      manifestLoadingMaxRetry: 1,
      levelLoadingMaxRetry: 1,
      fragLoadingMaxRetry: 1
    });
    previewHls = instance;
    instance.loadSource(url);
    instance.attachMedia(video);
    instance.on(Hls.Events.MANIFEST_PARSED, function () {
      if (token !== previewGeneration || previewHls !== instance) return;
      video.muted = true;
      video.volume = 0;
      var playPromise = video.play();
      if (playPromise && playPromise.catch) playPromise.catch(function () {});
    });
    instance.on(Hls.Events.ERROR, function (event, data) {
      if (data && data.fatal && previewHls === instance) {
        instance.destroy();
        previewHls = null;
        video.classList.remove("is-playing");
      }
    });
  }

  function startPreview(channel) {
    if (!channel || !channel.url) return;
    if (channel.url === previewUrl) return;
    stopPreview();

    var video = document.getElementById("stage-video");
    if (!video) return;

    var url = channel.url;
    var token = previewGeneration;
    previewUrl = url;

    function revealVideoIfReady() {
      if (token !== previewGeneration) return;
      if (video.videoWidth > 0) {
        video.classList.add("is-playing");
      }
    }

    video.onplaying = revealVideoIfReady;
    video.onloadeddata = revealVideoIfReady;
    video.oncanplay = revealVideoIfReady;

    var isHls = /\.m3u8(?:[?#]|$)/i.test(url);
    var tsUrl = VideoEngine.isRealWebOS && VideoEngine.isRealWebOS() && VideoEngine.toXtreamTsUrl
      ? VideoEngine.toXtreamTsUrl(url)
      : null;
    var playUrl = tsUrl || url;
    var canPlayNative = VideoEngine.isWebOS() ||
      !!(video.canPlayType && video.canPlayType("application/vnd.apple.mpegurl"));

    if (isHls && !tsUrl && !canPlayNative && window.Hls && Hls.isSupported()) {
      startPreviewHls(video, url, token);
      return;
    }

    video.onerror = function () {
      if (token !== previewGeneration) return;
      if (tsUrl && video.src !== url) {
        video.muted = true;
        video.volume = 0;
        video.src = url;
        video.load();
        var fallbackPromise = video.play();
        if (fallbackPromise && fallbackPromise.catch) fallbackPromise.catch(function () {});
        return;
      }
      if (isHls && window.Hls && Hls.isSupported()) {
        video.onerror = null;
        startPreviewHls(video, url, token);
      } else {
        video.classList.remove("is-playing");
      }
    };

    video.muted = true;
    video.volume = 0;
    video.src = playUrl;
    video.load();
    var playPromise = video.play();
    if (playPromise && playPromise.catch) playPromise.catch(function () {});
  }

  function updateStageBackdrop(channel) {
    var backdrop = document.getElementById("stage-backdrop");
    var art = document.getElementById("stage-backdrop-art");
    var palette = paletteFor(channel);

    if (backdrop) {
      backdrop.style.background =
        "radial-gradient(68% 80% at 74% 30%, " + palette[0] + " 0%, " + palette[1] + " 55%, #0d0d0d 100%), " +
        "linear-gradient(135deg, " + palette[1] + " 0%, #0d0d0d 100%)";
    }

    if (art) {
      var logo = channel && channel.tvgLogo;
      if (!logo) {
        art.classList.remove("is-visible");
        art.innerHTML = "";
        return;
      }
      var img = document.createElement("img");
      img.alt = "";
      try {
        img.referrerPolicy = "no-referrer";
      } catch (e) {}
      img.onload = function () {
        if (art.getAttribute("data-art-url") !== logo) return;
        art.classList.add("is-visible");
      };
      img.onerror = function () {
        if (art.getAttribute("data-art-url") !== logo) return;
        art.classList.remove("is-visible");
      };
      art.setAttribute("data-art-url", logo);
      art.classList.remove("is-visible");
      art.innerHTML = "";
      art.appendChild(img);
      img.src = logo;
    }
  }

  function selectChannel(index, immediatePreview) {
    var channels = Store.get().channels || [];
    if (!channels.length || index < 0 || index >= channels.length) return;
    selectedIndex = index;
    var channel = channels[index];

    var titleEl = document.querySelector(".stage-hero h1");
    var groupEl = document.querySelector(".stage-hero-group");
    var playBtn = document.getElementById("stage-play");

    if (titleEl) titleEl.textContent = channel.name || "Sin nombre";
    if (groupEl) groupEl.textContent = channel.groupTitle || "Sin categoria";
    if (playBtn) {
      playBtn.setAttribute("onclick", "App.playChannelAt(" + index + ")");
    }

    updateStageBackdrop(channel);

    stopPreview();
    previewTimer = setTimeout(function () {
      previewTimer = null;
      startPreview(channel);
    }, immediatePreview ? 350 : 1200);
  }

  function syncFocusedCard() {
    var current = SpatialNav.getCurrent();
    var railEl = rail();
    if (!current || !railEl || current.parentNode !== railEl) return;
    var idx = parseInt(current.getAttribute("data-index"), 10);
    if (!isNaN(idx) && idx !== selectedIndex) {
      selectChannel(idx, false);
    }
  }

  function handleKey(event) {
    SpatialNav.handleKey(event, root());
    ChannelRail.extend(rail(), Store.get().channels);
    syncFocusedCard();
  }

  return {
    render: async function (providerId) {
      var provider = Providers.getById(providerId);
      if (!provider) {
        Router.navigate("#login/fiberplus");
        return;
      }
      if (provider.requiresAuth && !AuthService.isLoggedIn(provider.id)) {
        Router.navigate("#login/" + provider.id);
        return;
      }

      if (typeof VideoEngine !== "undefined") VideoEngine.destroy();
      stopPreview();
      Store.setBackRoute("#login/fiberplus");
      Store.setOnBack(null);
      Store.setNavHandler(null);
      SpatialNav.clear();

      var channels = Store.getCachedChannels(provider.id) ||
        (provider.requiresAuth ? AuthService.getStoredChannels(provider.id) : null);

      if (!channels) {
        document.getElementById("app").innerHTML = StateMessage.fullscreen(
          StateMessage.loading("Obteniendo canales de " + provider.name + "...")
        );
        try {
          var session = provider.requiresAuth ? AuthService.getSession(provider.id) : {};
          channels = await IptvService.fetchForProvider(provider, session || {});
          if (provider.requiresAuth) AuthService.saveChannels(provider.id, channels);
        } catch (error) {
          document.getElementById("app").innerHTML = StateMessage.fullscreen(
            StateMessage.error("Error al cargar canales: " + error.message, "#login/fiberplus", "Volver")
          );
          return;
        }
      }

      if (!channels.length) {
        document.getElementById("app").innerHTML = StateMessage.fullscreen(
          StateMessage.error("No hay canales disponibles para este proveedor.", "#login/fiberplus", "Volver")
        );
        return;
      }

      Store.setChannels(provider.id, channels);
      var initialIndex = ChannelRail.indexOfUrl(channels, Store.getLastChannel(provider.id));
      if (initialIndex === -1) initialIndex = 0;
      selectedIndex = initialIndex;
      var initialChannel = channels[initialIndex];

      document.getElementById("app").innerHTML =
        '<div class="stage-page" id="home-page-body">' +
          '<div class="stage-backdrop" id="stage-backdrop">' +
            '<div class="stage-backdrop-art" id="stage-backdrop-art"></div>' +
          "</div>" +
          '<video class="stage-video" id="stage-video" muted autoplay loop playsinline></video>' +
          '<div class="stage-scrim"></div>' +
          (provider.requiresAuth
            ? '<button class="icon-btn corner-btn corner-btn-right" onclick="App.logout(\'' + Utils.escapeAttr(provider.id) + '\')" title="Cerrar sesión">' + Icons.logout(20) + "</button>"
            : "") +
          '<div class="stage-body">' +
            '<div class="stage-hero">' +
              "<h1>" + Utils.escapeHtml(initialChannel.name || "Sin nombre") + "</h1>" +
              '<div class="stage-hero-group">' + Utils.escapeHtml(initialChannel.groupTitle || "Sin categoria") + "</div>" +
              '<button class="btn btn-primary" id="stage-play" onclick="App.playChannelAt(' + initialIndex + ')">' + Icons.play(18) + " Ver ahora</button>" +
            "</div>" +
            '<div class="stage-rail">' +
              "<h2>Descubrir mas contenido</h2>" +
              '<div class="channels-row" id="stage-rail"></div>' +
            "</div>" +
          "</div>" +
        "</div>";

      var railEl = rail();
      ChannelRail.mount(railEl, channels, initialIndex);

      if (railEl) {
        railEl.addEventListener("mouseover", function (event) {
          var card = event.target && event.target.closest ? event.target.closest(".channel-card") : null;
          if (!card || card.parentNode !== railEl) return;
          var idx = parseInt(card.getAttribute("data-index"), 10);
          if (!isNaN(idx) && idx !== selectedIndex) {
            selectChannel(idx, false);
          }
        });
      }

      selectChannel(initialIndex, true);
      Store.setNavHandler(handleKey);
      SpatialNav.focusSelector("#stage-play", root());
    },

    teardown: stopPreview
  };
})();
