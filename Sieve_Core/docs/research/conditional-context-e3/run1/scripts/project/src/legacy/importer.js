'use strict';
// Reads the old pipe-separated export: "dd/mm/yyyy|customer|amountCents", one record per line.

var parseLegacyDate = function (s) {
  var parts = String(s).split('/');
  if (parts.length !== 3) return null;
  var day = parseInt(parts[0], 10);
  var month = parseInt(parts[1], 10);
  var year = parseInt(parts[2], 10);
  if (isNaN(day) || isNaN(month) || isNaN(year)) return null;
  return new Date(Date.UTC(year, month - 1, day));
};

function importLegacy(text) {
  var out = [];
  var lines = String(text).split('\n');
  for (var i = 0; i < lines.length; i++) {
    var f = lines[i].split('|');
    out.push({ date: parseLegacyDate(f[0]), customer: f[1], amountCents: parseInt(f[2], 10) });
  }
  return out;
}

module.exports = { importLegacy: importLegacy, parseLegacyDate: parseLegacyDate };
