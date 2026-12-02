var PlayerPage = (function () {
  var controlsTimer = null;
  var loadingDelayTimer = null;
  var providerId = null;
  var currentUrl = null;
  var railOpen = false;

  function getRail() {
    return document.getElementById("player-rail");
  }

  function currentIndex() {
    return ChannelRail.indexOfUrl(Store.get().channels, currentUrl);
  }

  function closeRail() {
    var page = document.getElementById("player-page");
    if (!page) return;
    railOpen = false;
    page.classList.remove("rail-open");
    showControls();
    SpatialNav.focusSelector("#player-toggle-play", page);
  }

  function stepChannel(delta) {
    var channels = Store.get().channels || [];
    if (channels.length < 2) return;
    var index = currentIndex();
    if (index === -1) index = 0;
    var next = channels[(index + delta + channels.length) % channels.length];
    if (next && next.url) {
      Router.navigate("#player/" + providerId + "/" + encodeURIComponent(next.url));
    }
  }

  function showError(message) {
    var page = document.getElementById("player-page");
    if (!page) return;
    var existing = document.getElementById("player-error-overlay");
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var overlay = document.createElement("div");
    overlay.id = "player-error-overlay";
    overlay.className = "player-error-overlay";
    overlay.innerHTML =
      '<div class="state-message is-error">' + Utils.escapeHtml(message) + "</div>" +
      '<div class="state-actions">' +
        '<button class="btn btn-ghost" onclick="PlayerPage.retry()">Reintentar</button>' +
        '<button class="btn btn-ghost" onclick="PlayerPage.skip(1)">Siguiente canal</button>' +
        '<button class="btn btn-primary" onclick="App.exitPlayer()">Volver</button>' +
      "</div>";
    page.appendChild(overlay);
    SpatialNav.focusFirst(overlay);
  }

  function clearError() {
    var existing = document.getElementById("player-error-overlay");
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  }

  function setLoading(isLoading) {
    var el = document.getElementById("player-loading");
    if (loadingDelayTimer) {
      clearTimeout(loadingDelayTimer);
      loadingDelayTimer = null;
    }
    if (!el) return;
    if (isLoading) {
      loadingDelayTimer = setTimeout(function () {
        loadingDelayTimer = null;
        var currentEl = document.getElementById("player-loading");
        if (currentEl) currentEl.classList.add("is-visible");
      }, 350);
    } else {
      el.classList.remove("is-visible");
    }
  }

  function updatePlayButton(state) {
    var btn = document.getElementById("player-toggle-play");
    if (!btn) return;
    btn.innerHTML = state.playing ? Icons.pause(22) : Icons.play(22);
    btn.setAttribute("title", state.playing ? "Pausa" : "Reproducir");
  }

  function showControls() {
    var page = document.getElementById("player-page");
    if (!page) return;
    page.classList.remove("controls-hidden");
    if (controlsTimer) clearTimeout(controlsTimer);
    if (!railOpen) {
      controlsTimer = setTimeout(function () {
        page.classList.add("controls-hidden");
      }, 4000);
    }
  }

  function handleBack() {
    if (railOpen) {
      closeRail();
    } else {
      Router.navigate(Store.get().backRoute || "#login/fiberplus");
    }
  }

  function openRail() {
    var page = document.getElementById("player-page");
    var rail = getRail();
    var channels = Store.get().channels;
    if (!page || !rail || !channels || !channels.length) return;
    railOpen = true;
    page.classList.add("rail-open");
    ChannelRail.mount(rail, channels, currentIndex());
    showControls();
    SpatialNav.focusSelector('.channel-card[data-index="' + currentIndex() + '"]', rail);
  }

  function handleKey(event) {
    showControls();
    if (event.keyCode === 41589 || event.key === "MediaPlayPause") {
      event.preventDefault();
      VideoEngine.togglePlay();
      return;
    }

    var errorOverlay = document.getElementById("player-error-overlay");
    if (errorOverlay) {
      SpatialNav.handleKey(event, errorOverlay);
      return;
    }

    var page = document.getElementById("player-page");
    var isDown = event.keyCode === 40 || event.key === "ArrowDown";
    var isUp = event.keyCode === 38 || event.key === "ArrowUp";

    if (!railOpen && isDown) {
      event.preventDefault();
      openRail();
      return;
    }

    if (railOpen) {
      if (isUp) {
        event.preventDefault();
        closeRail();
        return;
      }
      SpatialNav.handleKey(event, page);
      ChannelRail.extend(getRail(), Store.get().channels);
      return;
    }

    if (event.keyCode === 39 || event.key === "ArrowRight") {
      event.preventDefault();
      stepChannel(1);
    } else if (event.keyCode === 37 || event.key === "ArrowLeft") {
      event.preventDefault();
      stepChannel(-1);
    } else {
      SpatialNav.handleKey(event, page);
    }
  }

  function renderTitleHtml(channel) {
    return (
      "<h1>" + Utils.escapeHtml(channel ? channel.name || "Sin nombre" : "Reproduciendo") + "</h1>" +
      (channel && channel.groupTitle ? "<span>" + Utils.escapeHtml(channel.groupTitle) + "</span>" : "")
    );
  }

  return {
    render: function (nextProviderId, url) {
      var state = Store.get();
      var channel = null;
      if (state.channels && state.providerId === nextProviderId) {
        channel = state.channels.filter(function (item) {
          return item.url === url;
        })[0] || null;
      }

      providerId = nextProviderId;
      currentUrl = url;
      railOpen = false;
      Store.setLastChannel(nextProviderId, url);
      Store.setBackRoute("#home/" + nextProviderId);
      Store.setNavHandler(handleKey);
      Store.setOnBack(handleBack);

      var existingPage = document.getElementById("player-page");
      var existingVideo = document.getElementById("video-player");

      if (existingPage && existingVideo) {
        clearError();
        existingPage.classList.remove("rail-open");
        var titleEl = existingPage.querySelector(".player-title");
        if (titleEl) titleEl.innerHTML = renderTitleHtml(channel);
        updatePlayButton({ playing: true });
        VideoEngine.init(existingVideo);
        VideoEngine.onStateChange(updatePlayButton);
        VideoEngine.onError(showError);
        VideoEngine.onLoading(setLoading);
        VideoEngine.load(url);
        showControls();
        SpatialNav.focusSelector("#player-toggle-play", existingPage);
        return;
      }

      VideoEngine.destroy();
      document.getElementById("app").innerHTML =
        '<div class="player-page" id="player-page">' +
          '<video id="video-player" class="player-video" autoplay></video>' +
          '<div class="player-loading" id="player-loading" aria-hidden="true">' +
            '<div class="player-loading-bar"></div>' +
          "</div>" +
          '<div class="player-top">' +
            '<button class="icon-btn" onclick="App.exitPlayer()" title="Volver">' + Icons.back(20) + "</button>" +
            '<div class="player-title">' + renderTitleHtml(channel) + "</div>" +
          "</div>" +
          '<div class="player-bottom">' +
            '<div class="player-controls">' +
              '<button class="icon-btn icon-btn-lg" id="player-toggle-play" title="Pausa">' + Icons.pause(22) + "</button>" +
            "</div>" +
            '<div class="player-rail"><div class="channels-row" id="player-rail"></div></div>' +
          "</div>" +
        "</div>";

      VideoEngine.init(document.getElementById("video-player"));
      VideoEngine.onStateChange(updatePlayButton);
      VideoEngine.onError(showError);
      VideoEngine.onLoading(setLoading);
      VideoEngine.load(url);

      document.getElementById("player-toggle-play").addEventListener("click", function () {
        VideoEngine.togglePlay();
      });
      document.addEventListener("mousemove", showControls);
      showControls();
      SpatialNav.focusSelector("#player-toggle-play", document.getElementById("player-page"));
    },

    teardown: function () {
      document.removeEventListener("mousemove", showControls);
      if (controlsTimer) {
        clearTimeout(controlsTimer);
        controlsTimer = null;
      }
      if (loadingDelayTimer) {
        clearTimeout(loadingDelayTimer);
        loadingDelayTimer = null;
      }
      railOpen = false;
      Store.setOnBack(null);
      VideoEngine.destroy();
    },

    retry: function () {
      clearError();
      VideoEngine.load(currentUrl);
      SpatialNav.focusFirst(document.getElementById("player-page"));
    },

    skip: function (delta) {
      clearError();
      stepChannel(delta);
    }
  };
})();
