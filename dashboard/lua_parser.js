(function (root) {
  "use strict";

  function Parser(input) {
    this.src = String(input || "");
    this.pos = 0;
    this.len = this.src.length;
  }

  Parser.prototype.skipWhitespaceAndComments = function () {
    while (this.pos < this.len) {
      var ch = this.src[this.pos];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        this.pos++;
        continue;
      }
      if (ch === "-" && this.src[this.pos + 1] === "-") {
        this.pos += 2;
        if (this.src[this.pos] === "[") {
          var eqCount = this.matchLongBracketOpen();
          if (eqCount >= 0) {
            this.readLongBracketBody(eqCount);
            continue;
          }
        }
        while (this.pos < this.len && this.src[this.pos] !== "\n") {
          this.pos++;
        }
        continue;
      }
      break;
    }
  };

  Parser.prototype.matchLongBracketOpen = function () {
    if (this.src[this.pos] !== "[") return -1;
    var p = this.pos + 1;
    var eq = 0;
    while (p < this.len && this.src[p] === "=") {
      eq++;
      p++;
    }
    if (p < this.len && this.src[p] === "[") {
      this.pos = p + 1;
      return eq;
    }
    return -1;
  };

  Parser.prototype.readLongBracketBody = function (eqCount) {
    if (this.src[this.pos] === "\r" && this.src[this.pos + 1] === "\n") {
      this.pos += 2;
    } else if (this.src[this.pos] === "\n") {
      this.pos += 1;
    }
    var close = "]" + "=".repeat(eqCount) + "]";
    var idx = this.src.indexOf(close, this.pos);
    if (idx === -1) {
      var rest = this.src.slice(this.pos);
      this.pos = this.len;
      return rest;
    }
    var body = this.src.slice(this.pos, idx);
    this.pos = idx + close.length;
    return body;
  };

  Parser.prototype.readString = function (quote) {
    this.pos++; // skip opening quote
    var out = "";
    while (this.pos < this.len) {
      var ch = this.src[this.pos];
      if (ch === quote) {
        this.pos++;
        return out;
      }
      if (ch === "\\") {
        this.pos++;
        if (this.pos >= this.len) break;
        var esc = this.src[this.pos];
        if (esc === "n") { out += "\n"; this.pos++; }
        else if (esc === "r") { out += "\r"; this.pos++; }
        else if (esc === "t") { out += "\t"; this.pos++; }
        else if (esc === "\\") { out += "\\"; this.pos++; }
        else if (esc === "\"") { out += "\""; this.pos++; }
        else if (esc === "'") { out += "'"; this.pos++; }
        else if (esc === "a") { out += "\x07"; this.pos++; }
        else if (esc === "b") { out += "\b"; this.pos++; }
        else if (esc === "f") { out += "\f"; this.pos++; }
        else if (esc === "v") { out += "\v"; this.pos++; }
        else if (esc === "\n") { out += "\n"; this.pos++; }
        else if (esc === "\r") {
          out += "\n";
          this.pos++;
          if (this.src[this.pos] === "\n") this.pos++;
        } else if (esc >= "0" && esc <= "9") {
          var digits = esc;
          this.pos++;
          for (var i = 0; i < 2 && this.pos < this.len; i++) {
            var d = this.src[this.pos];
            if (d >= "0" && d <= "9") {
              digits += d;
              this.pos++;
            } else {
              break;
            }
          }
          out += String.fromCharCode(parseInt(digits, 10));
        } else {
          out += esc;
          this.pos++;
        }
      } else {
        out += ch;
        this.pos++;
      }
    }
    throw new Error("Stringa Lua non terminata alla posizione " + this.pos);
  };

  Parser.prototype.readNumber = function () {
    var start = this.pos;
    var slice = this.src.slice(this.pos);
    var m = slice.match(/^-?(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/);
    if (!m) {
      throw new Error("Numero Lua non valido alla posizione " + start);
    }
    this.pos += m[0].length;
    return Number(m[0]);
  };

  Parser.prototype.readIdentifier = function () {
    var start = this.pos;
    while (this.pos < this.len && /[A-Za-z0-9_]/.test(this.src[this.pos])) {
      this.pos++;
    }
    return this.src.slice(start, this.pos);
  };

  Parser.prototype.parseValue = function () {
    this.skipWhitespaceAndComments();
    if (this.pos >= this.len) {
      throw new Error("Fine inattesa del file Lua");
    }
    var ch = this.src[this.pos];

    if (ch === "{") {
      return this.parseTable();
    }
    if (ch === "\"" || ch === "'") {
      return this.readString(ch);
    }
    if (ch === "[") {
      var eq = this.matchLongBracketOpen();
      if (eq >= 0) {
        return this.readLongBracketBody(eq);
      }
    }
    if (ch === "-" || ch === "." || (ch >= "0" && ch <= "9")) {
      return this.readNumber();
    }
    if (/[A-Za-z_]/.test(ch)) {
      var ident = this.readIdentifier();
      if (ident === "true") return true;
      if (ident === "false") return false;
      if (ident === "nil") return null;
      return ident;
    }

    throw new Error("Token Lua inatteso '" + ch + "' alla posizione " + this.pos);
  };

  Parser.prototype.parseTable = function () {
    this.pos++; // skip '{'
    var arrayPart = [];
    var mapPart = {};
    var hasMapKeys = false;
    var implicitIndex = 1;

    while (this.pos < this.len) {
      this.skipWhitespaceAndComments();
      if (this.pos >= this.len) {
        throw new Error("Tabella Lua non chiusa");
      }
      var ch = this.src[this.pos];
      if (ch === "}") {
        this.pos++;
        break;
      }

      // Check [expr] = val
      if (ch === "[") {
        var saved = this.pos;
        var eqTest = this.matchLongBracketOpen();
        if (eqTest >= 0) {
          // Long bracket string as positional value
          this.pos = saved;
          var lbVal = this.parseValue();
          arrayPart[implicitIndex - 1] = lbVal;
          implicitIndex++;
        } else {
          this.pos++; // skip '['
          var key = this.parseValue();
          this.skipWhitespaceAndComments();
          if (this.src[this.pos] !== "]") {
            throw new Error("Atteso ']' nella chiave della tabella alla posizione " + this.pos);
          }
          this.pos++;
          this.skipWhitespaceAndComments();
          if (this.src[this.pos] !== "=") {
            throw new Error("Atteso '=' dopo la chiave della tabella alla posizione " + this.pos);
          }
          this.pos++;
          var val = this.parseValue();
          if (typeof key === "number" && Number.isInteger(key) && key >= 1 && !hasMapKeys && key === implicitIndex) {
            arrayPart.push(val);
            implicitIndex++;
          } else {
            hasMapKeys = true;
            mapPart[String(key)] = val;
          }
        }
      } else if (/[A-Za-z_]/.test(ch)) {
        // Could be identifier = val OR boolean/nil/ident positional value
        var savePos = this.pos;
        var ident = this.readIdentifier();
        this.skipWhitespaceAndComments();
        if (this.src[this.pos] === "=") {
          this.pos++;
          var mVal = this.parseValue();
          hasMapKeys = true;
          mapPart[ident] = mVal;
        } else {
          this.pos = savePos;
          var pVal = this.parseValue();
          arrayPart.push(pVal);
          implicitIndex++;
        }
      } else {
        var posVal = this.parseValue();
        arrayPart.push(posVal);
        implicitIndex++;
      }

      this.skipWhitespaceAndComments();
      if (this.src[this.pos] === "," || this.src[this.pos] === ";") {
        this.pos++;
      }
    }

    if (!hasMapKeys) {
      return arrayPart;
    }
    if (arrayPart.length > 0) {
      for (var i = 0; i < arrayPart.length; i++) {
        mapPart[String(i + 1)] = arrayPart[i];
      }
    }
    return mapPart;
  };

  function parseSavedVariables(luaText) {
    var parser = new Parser(luaText);
    var globals = {};

    while (true) {
      parser.skipWhitespaceAndComments();
      if (parser.pos >= parser.len) break;

      var varName = parser.readIdentifier();
      if (!varName) {
        throw new Error("Atteso identificatore di variabile globale alla posizione " + parser.pos);
      }
      parser.skipWhitespaceAndComments();
      if (parser.src[parser.pos] !== "=") {
        throw new Error("Atteso '=' dopo '" + varName + "'");
      }
      parser.pos++;
      globals[varName] = parser.parseValue();
    }

    return globals;
  }

  var api = {
    parseSavedVariables: parseSavedVariables,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.LuaSavedVarsParser = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
