var ChannelCard = (function () {
  function getInitials(name) {
    var cleaned = String(name || "")
      .replace(/^\d+(?:[.\-]\d+)*\s*[-:.]?\s*/, "")
      .replace(/[^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ\s]/g, " ")
      .trim();
    if (!cleaned) return "TV";
    var words = cleaned.split(/\s+/);
    if (words.length >= 2) {
      return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
    }
    return words[0].slice(0, 3).toUpperCase();
  }

  return {
    render: function (channel, index, isActive) {
      var name = channel.name || "Sin nombre";
      var logo = channel.tvgLogo || "";
      var badge = getInitials(name);
      var group = channel.groupTitle ? channel.groupTitle.slice(0, 14) : "EN VIVO";

      return (
        '<div class="channel-card' + (isActive ? " active" : "") + '" data-index="' + index + '" onclick="App.playChannelAt(' + index + ')">' +
          '<div class="channel-card-media">' +
            '<div class="channel-card-fallback">' +
              '<span class="channel-card-badge">' + Utils.escapeHtml(badge) + "</span>" +
              '<span class="channel-card-tag">' + Utils.escapeHtml(group) + "</span>" +
            "</div>" +
            (logo ? '<img class="channel-card-logo" data-logo="' + Utils.escapeAttr(logo) + '" referrerpolicy="no-referrer" alt="" />' : "") +
          "</div>" +
          '<div class="channel-card-name">' + Utils.escapeHtml(name) + "</div>" +
        "</div>"
      );
    }
  };
})();
