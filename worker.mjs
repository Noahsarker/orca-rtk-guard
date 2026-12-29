// src/env.ts
import * as fs from "node:fs";
import { join, dirname, basename, delimiter, isAbsolute, sep } from "node:path";
import { homedir } from "node:os";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import * as net from "node:net";
import * as http from "node:http";

// node_modules/jsonc-parser/lib/esm/impl/scanner.js
function createScanner(text, ignoreTrivia = false) {
  const len = text.length;
  let pos = 0, value = "", tokenOffset = 0, token = 16, lineNumber = 0, lineStartOffset = 0, tokenLineStartOffset = 0, prevTokenLineStartOffset = 0, scanError = 0;
  function scanHexDigits(count, exact) {
    let digits = 0;
    let value2 = 0;
    while (digits < count || !exact) {
      let ch = text.charCodeAt(pos);
      if (ch >= 48 && ch <= 57) {
        value2 = value2 * 16 + ch - 48;
      } else if (ch >= 65 && ch <= 70) {
        value2 = value2 * 16 + ch - 65 + 10;
      } else if (ch >= 97 && ch <= 102) {
        value2 = value2 * 16 + ch - 97 + 10;
      } else {
        break;
      }
      pos++;
      digits++;
    }
    if (digits < count) {
      value2 = -1;
    }
    return value2;
  }
  function setPosition(newPosition) {
    pos = newPosition;
    value = "";
    tokenOffset = 0;
    token = 16;
    scanError = 0;
  }
  function scanNumber() {
    let start = pos;
    if (text.charCodeAt(pos) === 48) {
      pos++;
    } else {
      pos++;
      while (pos < text.length && isDigit(text.charCodeAt(pos))) {
        pos++;
      }
    }
    if (pos < text.length && text.charCodeAt(pos) === 46) {
      pos++;
      if (pos < text.length && isDigit(text.charCodeAt(pos))) {
        pos++;
        while (pos < text.length && isDigit(text.charCodeAt(pos))) {
          pos++;
        }
      } else {
        scanError = 3;
        return text.substring(start, pos);
      }
    }
    let end = pos;
    if (pos < text.length && (text.charCodeAt(pos) === 69 || text.charCodeAt(pos) === 101)) {
      pos++;
      if (pos < text.length && text.charCodeAt(pos) === 43 || text.charCodeAt(pos) === 45) {
        pos++;
      }
      if (pos < text.length && isDigit(text.charCodeAt(pos))) {
        pos++;
        while (pos < text.length && isDigit(text.charCodeAt(pos))) {
          pos++;
        }
        end = pos;
      } else {
        scanError = 3;
      }
    }
    return text.substring(start, end);
  }
  function scanString() {
    let result = "", start = pos;
    while (true) {
      if (pos >= len) {
        result += text.substring(start, pos);
        scanError = 2;
        break;
      }
      const ch = text.charCodeAt(pos);
      if (ch === 34) {
        result += text.substring(start, pos);
        pos++;
        break;
      }
      if (ch === 92) {
        result += text.substring(start, pos);
        pos++;
        if (pos >= len) {
          scanError = 2;
          break;
        }
        const ch2 = text.charCodeAt(pos++);
        switch (ch2) {
          case 34:
            result += '"';
            break;
          case 92:
            result += "\\";
            break;
          case 47:
            result += "/";
            break;
          case 98:
            result += "\b";
            break;
          case 102:
            result += "\f";
            break;
          case 110:
            result += "\n";
            break;
          case 114:
            result += "\r";
            break;
          case 116:
            result += "	";
            break;
          case 117:
            const ch3 = scanHexDigits(4, true);
            if (ch3 >= 0) {
              result += String.fromCharCode(ch3);
            } else {
              scanError = 4;
            }
            break;
          default:
            scanError = 5;
        }
        start = pos;
        continue;
      }
      if (ch >= 0 && ch <= 31) {
        if (isLineBreak(ch)) {
          result += text.substring(start, pos);
          scanError = 2;
          break;
        } else {
          scanError = 6;
        }
      }
      pos++;
    }
    return result;
  }
  function scanNext() {
    value = "";
    scanError = 0;
    tokenOffset = pos;
    lineStartOffset = lineNumber;
    prevTokenLineStartOffset = tokenLineStartOffset;
    if (pos >= len) {
      tokenOffset = len;
      return token = 17;
    }
    let code = text.charCodeAt(pos);
    if (isWhiteSpace(code)) {
      do {
        pos++;
        value += String.fromCharCode(code);
        code = text.charCodeAt(pos);
      } while (isWhiteSpace(code));
      return token = 15;
    }
    if (isLineBreak(code)) {
      pos++;
      value += String.fromCharCode(code);
      if (code === 13 && text.charCodeAt(pos) === 10) {
        pos++;
        value += "\n";
      }
      lineNumber++;
      tokenLineStartOffset = pos;
      return token = 14;
    }
    switch (code) {
      // tokens: []{}:,
      case 123:
        pos++;
        return token = 1;
      case 125:
        pos++;
        return token = 2;
      case 91:
        pos++;
        return token = 3;
      case 93:
        pos++;
        return token = 4;
      case 58:
        pos++;
        return token = 6;
      case 44:
        pos++;
        return token = 5;
      // strings
      case 34:
        pos++;
        value = scanString();
        return token = 10;
      // comments
      case 47:
        const start = pos - 1;
        if (text.charCodeAt(pos + 1) === 47) {
          pos += 2;
          while (pos < len) {
            if (isLineBreak(text.charCodeAt(pos))) {
              break;
            }
            pos++;
          }
          value = text.substring(start, pos);
          return token = 12;
        }
        if (text.charCodeAt(pos + 1) === 42) {
          pos += 2;
          const safeLength = len - 1;
          let commentClosed = false;
          while (pos < safeLength) {
            const ch = text.charCodeAt(pos);
            if (ch === 42 && text.charCodeAt(pos + 1) === 47) {
              pos += 2;
              commentClosed = true;
              break;
            }
            pos++;
            if (isLineBreak(ch)) {
              if (ch === 13 && text.charCodeAt(pos) === 10) {
                pos++;
              }
              lineNumber++;
              tokenLineStartOffset = pos;
            }
          }
          if (!commentClosed) {
            pos++;
            scanError = 1;
          }
          value = text.substring(start, pos);
          return token = 13;
        }
        value += String.fromCharCode(code);
        pos++;
        return token = 16;
      // numbers
      case 45:
        value += String.fromCharCode(code);
        pos++;
        if (pos === len || !isDigit(text.charCodeAt(pos))) {
          return token = 16;
        }
      // found a minus, followed by a number so
      // we fall through to proceed with scanning
      // numbers
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
        value += scanNumber();
        return token = 11;
      // literals and unknown symbols
      default:
        while (pos < len && isUnknownContentCharacter(code)) {
          pos++;
          code = text.charCodeAt(pos);
        }
        if (tokenOffset !== pos) {
          value = text.substring(tokenOffset, pos);
          switch (value) {
            case "true":
              return token = 8;
            case "false":
              return token = 9;
            case "null":
              return token = 7;
          }
          return token = 16;
        }
        value += String.fromCharCode(code);
        pos++;
        return token = 16;
    }
  }
  function isUnknownContentCharacter(code) {
    if (isWhiteSpace(code) || isLineBreak(code)) {
      return false;
    }
    switch (code) {
      case 125:
      case 93:
      case 123:
      case 91:
      case 34:
      case 58:
      case 44:
      case 47:
        return false;
    }
    return true;
  }
  function scanNextNonTrivia() {
    let result;
    do {
      result = scanNext();
    } while (result >= 12 && result <= 15);
    return result;
  }
  return {
    setPosition,
    getPosition: () => pos,
    scan: ignoreTrivia ? scanNextNonTrivia : scanNext,
    getToken: () => token,
    getTokenValue: () => value,
    getTokenOffset: () => tokenOffset,
    getTokenLength: () => pos - tokenOffset,
    getTokenStartLine: () => lineStartOffset,
    getTokenStartCharacter: () => tokenOffset - prevTokenLineStartOffset,
    getTokenError: () => scanError
  };
}
function isWhiteSpace(ch) {
  return ch === 32 || ch === 9;
}
function isLineBreak(ch) {
  return ch === 10 || ch === 13;
}
function isDigit(ch) {
  return ch >= 48 && ch <= 57;
}
var CharacterCodes;
(function(CharacterCodes2) {
  CharacterCodes2[CharacterCodes2["lineFeed"] = 10] = "lineFeed";
  CharacterCodes2[CharacterCodes2["carriageReturn"] = 13] = "carriageReturn";
  CharacterCodes2[CharacterCodes2["space"] = 32] = "space";
  CharacterCodes2[CharacterCodes2["_0"] = 48] = "_0";
  CharacterCodes2[CharacterCodes2["_1"] = 49] = "_1";
  CharacterCodes2[CharacterCodes2["_2"] = 50] = "_2";
  CharacterCodes2[CharacterCodes2["_3"] = 51] = "_3";
  CharacterCodes2[CharacterCodes2["_4"] = 52] = "_4";
  CharacterCodes2[CharacterCodes2["_5"] = 53] = "_5";
  CharacterCodes2[CharacterCodes2["_6"] = 54] = "_6";
  CharacterCodes2[CharacterCodes2["_7"] = 55] = "_7";
  CharacterCodes2[CharacterCodes2["_8"] = 56] = "_8";
  CharacterCodes2[CharacterCodes2["_9"] = 57] = "_9";
  CharacterCodes2[CharacterCodes2["a"] = 97] = "a";
  CharacterCodes2[CharacterCodes2["b"] = 98] = "b";
  CharacterCodes2[CharacterCodes2["c"] = 99] = "c";
  CharacterCodes2[CharacterCodes2["d"] = 100] = "d";
  CharacterCodes2[CharacterCodes2["e"] = 101] = "e";
  CharacterCodes2[CharacterCodes2["f"] = 102] = "f";
  CharacterCodes2[CharacterCodes2["g"] = 103] = "g";
  CharacterCodes2[CharacterCodes2["h"] = 104] = "h";
  CharacterCodes2[CharacterCodes2["i"] = 105] = "i";
  CharacterCodes2[CharacterCodes2["j"] = 106] = "j";
  CharacterCodes2[CharacterCodes2["k"] = 107] = "k";
  CharacterCodes2[CharacterCodes2["l"] = 108] = "l";
  CharacterCodes2[CharacterCodes2["m"] = 109] = "m";
  CharacterCodes2[CharacterCodes2["n"] = 110] = "n";
  CharacterCodes2[CharacterCodes2["o"] = 111] = "o";
  CharacterCodes2[CharacterCodes2["p"] = 112] = "p";
  CharacterCodes2[CharacterCodes2["q"] = 113] = "q";
  CharacterCodes2[CharacterCodes2["r"] = 114] = "r";
  CharacterCodes2[CharacterCodes2["s"] = 115] = "s";
  CharacterCodes2[CharacterCodes2["t"] = 116] = "t";
  CharacterCodes2[CharacterCodes2["u"] = 117] = "u";
  CharacterCodes2[CharacterCodes2["v"] = 118] = "v";
  CharacterCodes2[CharacterCodes2["w"] = 119] = "w";
  CharacterCodes2[CharacterCodes2["x"] = 120] = "x";
  CharacterCodes2[CharacterCodes2["y"] = 121] = "y";
  CharacterCodes2[CharacterCodes2["z"] = 122] = "z";
  CharacterCodes2[CharacterCodes2["A"] = 65] = "A";
  CharacterCodes2[CharacterCodes2["B"] = 66] = "B";
  CharacterCodes2[CharacterCodes2["C"] = 67] = "C";
  CharacterCodes2[CharacterCodes2["D"] = 68] = "D";
  CharacterCodes2[CharacterCodes2["E"] = 69] = "E";
  CharacterCodes2[CharacterCodes2["F"] = 70] = "F";
  CharacterCodes2[CharacterCodes2["G"] = 71] = "G";
  CharacterCodes2[CharacterCodes2["H"] = 72] = "H";
  CharacterCodes2[CharacterCodes2["I"] = 73] = "I";
  CharacterCodes2[CharacterCodes2["J"] = 74] = "J";
  CharacterCodes2[CharacterCodes2["K"] = 75] = "K";
  CharacterCodes2[CharacterCodes2["L"] = 76] = "L";
  CharacterCodes2[CharacterCodes2["M"] = 77] = "M";
  CharacterCodes2[CharacterCodes2["N"] = 78] = "N";
  CharacterCodes2[CharacterCodes2["O"] = 79] = "O";
  CharacterCodes2[CharacterCodes2["P"] = 80] = "P";
  CharacterCodes2[CharacterCodes2["Q"] = 81] = "Q";
  CharacterCodes2[CharacterCodes2["R"] = 82] = "R";
  CharacterCodes2[CharacterCodes2["S"] = 83] = "S";
  CharacterCodes2[CharacterCodes2["T"] = 84] = "T";
  CharacterCodes2[CharacterCodes2["U"] = 85] = "U";
  CharacterCodes2[CharacterCodes2["V"] = 86] = "V";
  CharacterCodes2[CharacterCodes2["W"] = 87] = "W";
  CharacterCodes2[CharacterCodes2["X"] = 88] = "X";
  CharacterCodes2[CharacterCodes2["Y"] = 89] = "Y";
  CharacterCodes2[CharacterCodes2["Z"] = 90] = "Z";
  CharacterCodes2[CharacterCodes2["asterisk"] = 42] = "asterisk";
  CharacterCodes2[CharacterCodes2["backslash"] = 92] = "backslash";
  CharacterCodes2[CharacterCodes2["closeBrace"] = 125] = "closeBrace";
  CharacterCodes2[CharacterCodes2["closeBracket"] = 93] = "closeBracket";
  CharacterCodes2[CharacterCodes2["colon"] = 58] = "colon";
  CharacterCodes2[CharacterCodes2["comma"] = 44] = "comma";
  CharacterCodes2[CharacterCodes2["dot"] = 46] = "dot";
  CharacterCodes2[CharacterCodes2["doubleQuote"] = 34] = "doubleQuote";
  CharacterCodes2[CharacterCodes2["minus"] = 45] = "minus";
  CharacterCodes2[CharacterCodes2["openBrace"] = 123] = "openBrace";
  CharacterCodes2[CharacterCodes2["openBracket"] = 91] = "openBracket";
  CharacterCodes2[CharacterCodes2["plus"] = 43] = "plus";
  CharacterCodes2[CharacterCodes2["slash"] = 47] = "slash";
  CharacterCodes2[CharacterCodes2["formFeed"] = 12] = "formFeed";
  CharacterCodes2[CharacterCodes2["tab"] = 9] = "tab";
})(CharacterCodes || (CharacterCodes = {}));

// node_modules/jsonc-parser/lib/esm/impl/string-intern.js
var cachedSpaces = new Array(20).fill(0).map((_, index) => {
  return " ".repeat(index);
});
var maxCachedValues = 200;
var cachedBreakLinesWithSpaces = {
  " ": {
    "\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\n" + " ".repeat(index);
    }),
    "\r": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r" + " ".repeat(index);
    }),
    "\r\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r\n" + " ".repeat(index);
    })
  },
  "	": {
    "\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\n" + "	".repeat(index);
    }),
    "\r": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r" + "	".repeat(index);
    }),
    "\r\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r\n" + "	".repeat(index);
    })
  }
};
var supportedEols = ["\n", "\r", "\r\n"];

// node_modules/jsonc-parser/lib/esm/impl/format.js
function format(documentText, range, options) {
  let initialIndentLevel;
  let formatText;
  let formatTextStart;
  let rangeStart;
  let rangeEnd;
  if (range) {
    rangeStart = range.offset;
    rangeEnd = rangeStart + range.length;
    formatTextStart = rangeStart;
    while (formatTextStart > 0 && !isEOL(documentText, formatTextStart - 1)) {
      formatTextStart--;
    }
    let endOffset = rangeEnd;
    while (endOffset < documentText.length && !isEOL(documentText, endOffset)) {
      endOffset++;
    }
    formatText = documentText.substring(formatTextStart, endOffset);
    initialIndentLevel = computeIndentLevel(formatText, options);
  } else {
    formatText = documentText;
    initialIndentLevel = 0;
    formatTextStart = 0;
    rangeStart = 0;
    rangeEnd = documentText.length;
  }
  const eol = getEOL(options, documentText);
  const eolFastPathSupported = supportedEols.includes(eol);
  let numberLineBreaks = 0;
  let indentLevel = 0;
  let indentValue;
  if (options.insertSpaces) {
    indentValue = cachedSpaces[options.tabSize || 4] ?? repeat(cachedSpaces[1], options.tabSize || 4);
  } else {
    indentValue = "	";
  }
  const indentType = indentValue === "	" ? "	" : " ";
  let scanner = createScanner(formatText, false);
  let hasError = false;
  function newLinesAndIndent() {
    if (numberLineBreaks > 1) {
      return repeat(eol, numberLineBreaks) + repeat(indentValue, initialIndentLevel + indentLevel);
    }
    const amountOfSpaces = indentValue.length * (initialIndentLevel + indentLevel);
    if (!eolFastPathSupported || amountOfSpaces > cachedBreakLinesWithSpaces[indentType][eol].length) {
      return eol + repeat(indentValue, initialIndentLevel + indentLevel);
    }
    if (amountOfSpaces <= 0) {
      return eol;
    }
    return cachedBreakLinesWithSpaces[indentType][eol][amountOfSpaces];
  }
  function scanNext() {
    let token = scanner.scan();
    numberLineBreaks = 0;
    while (token === 15 || token === 14) {
      if (token === 14 && options.keepLines) {
        numberLineBreaks += 1;
      } else if (token === 14) {
        numberLineBreaks = 1;
      }
      token = scanner.scan();
    }
    hasError = token === 16 || scanner.getTokenError() !== 0;
    return token;
  }
  const editOperations = [];
  function addEdit(text, startOffset, endOffset) {
    if (!hasError && (!range || startOffset < rangeEnd && endOffset > rangeStart) && documentText.substring(startOffset, endOffset) !== text) {
      editOperations.push({ offset: startOffset, length: endOffset - startOffset, content: text });
    }
  }
  let firstToken = scanNext();
  if (options.keepLines && numberLineBreaks > 0) {
    addEdit(repeat(eol, numberLineBreaks), 0, 0);
  }
  if (firstToken !== 17) {
    let firstTokenStart = scanner.getTokenOffset() + formatTextStart;
    let initialIndent = indentValue.length * initialIndentLevel < 20 && options.insertSpaces ? cachedSpaces[indentValue.length * initialIndentLevel] : repeat(indentValue, initialIndentLevel);
    addEdit(initialIndent, formatTextStart, firstTokenStart);
  }
  while (firstToken !== 17) {
    let firstTokenEnd = scanner.getTokenOffset() + scanner.getTokenLength() + formatTextStart;
    let secondToken = scanNext();
    let replaceContent = "";
    let needsLineBreak = false;
    while (numberLineBreaks === 0 && (secondToken === 12 || secondToken === 13)) {
      let commentTokenStart = scanner.getTokenOffset() + formatTextStart;
      addEdit(cachedSpaces[1], firstTokenEnd, commentTokenStart);
      firstTokenEnd = scanner.getTokenOffset() + scanner.getTokenLength() + formatTextStart;
      needsLineBreak = secondToken === 12;
      replaceContent = needsLineBreak ? newLinesAndIndent() : "";
      secondToken = scanNext();
    }
    if (secondToken === 2) {
      if (firstToken !== 1) {
        indentLevel--;
      }
      ;
      if (options.keepLines && numberLineBreaks > 0 || !options.keepLines && firstToken !== 1) {
        replaceContent = newLinesAndIndent();
      } else if (options.keepLines) {
        replaceContent = cachedSpaces[1];
      }
    } else if (secondToken === 4) {
      if (firstToken !== 3) {
        indentLevel--;
      }
      ;
      if (options.keepLines && numberLineBreaks > 0 || !options.keepLines && firstToken !== 3) {
        replaceContent = newLinesAndIndent();
      } else if (options.keepLines) {
        replaceContent = cachedSpaces[1];
      }
    } else {
      switch (firstToken) {
        case 3:
        case 1:
          indentLevel++;
          if (options.keepLines && numberLineBreaks > 0 || !options.keepLines) {
            replaceContent = newLinesAndIndent();
          } else {
            replaceContent = cachedSpaces[1];
          }
          break;
        case 5:
          if (options.keepLines && numberLineBreaks > 0 || !options.keepLines) {
            replaceContent = newLinesAndIndent();
          } else {
            replaceContent = cachedSpaces[1];
          }
          break;
        case 12:
          replaceContent = newLinesAndIndent();
          break;
        case 13:
          if (numberLineBreaks > 0) {
            replaceContent = newLinesAndIndent();
          } else if (!needsLineBreak) {
            replaceContent = cachedSpaces[1];
          }
          break;
        case 6:
          if (options.keepLines && numberLineBreaks > 0) {
            replaceContent = newLinesAndIndent();
          } else if (!needsLineBreak) {
            replaceContent = cachedSpaces[1];
          }
          break;
        case 10:
          if (options.keepLines && numberLineBreaks > 0) {
            replaceContent = newLinesAndIndent();
          } else if (secondToken === 6 && !needsLineBreak) {
            replaceContent = "";
          }
          break;
        case 7:
        case 8:
        case 9:
        case 11:
        case 2:
        case 4:
          if (options.keepLines && numberLineBreaks > 0) {
            replaceContent = newLinesAndIndent();
          } else {
            if ((secondToken === 12 || secondToken === 13) && !needsLineBreak) {
              replaceContent = cachedSpaces[1];
            } else if (secondToken !== 5 && secondToken !== 17) {
              hasError = true;
            }
          }
          break;
        case 16:
          hasError = true;
          break;
      }
      if (numberLineBreaks > 0 && (secondToken === 12 || secondToken === 13)) {
        replaceContent = newLinesAndIndent();
      }
    }
    if (secondToken === 17) {
      if (options.keepLines && numberLineBreaks > 0) {
        replaceContent = newLinesAndIndent();
      } else {
        replaceContent = options.insertFinalNewline ? eol : "";
      }
    }
    const secondTokenStart = scanner.getTokenOffset() + formatTextStart;
    addEdit(replaceContent, firstTokenEnd, secondTokenStart);
    firstToken = secondToken;
  }
  return editOperations;
}
function repeat(s, count) {
  let result = "";
  for (let i = 0; i < count; i++) {
    result += s;
  }
  return result;
}
function computeIndentLevel(content, options) {
  let i = 0;
  let nChars = 0;
  const tabSize = options.tabSize || 4;
  while (i < content.length) {
    let ch = content.charAt(i);
    if (ch === cachedSpaces[1]) {
      nChars++;
    } else if (ch === "	") {
      nChars += tabSize;
    } else {
      break;
    }
    i++;
  }
  return Math.floor(nChars / tabSize);
}
function getEOL(options, text) {
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === "\r") {
      if (i + 1 < text.length && text.charAt(i + 1) === "\n") {
        return "\r\n";
      }
      return "\r";
    } else if (ch === "\n") {
      return "\n";
    }
  }
  return options && options.eol || "\n";
}
function isEOL(text, offset) {
  return "\r\n".indexOf(text.charAt(offset)) !== -1;
}

// node_modules/jsonc-parser/lib/esm/impl/parser.js
var ParseOptions;
(function(ParseOptions2) {
  ParseOptions2.DEFAULT = {
    allowTrailingComma: false
  };
})(ParseOptions || (ParseOptions = {}));
function parse(text, errors = [], options = ParseOptions.DEFAULT) {
  let currentProperty = null;
  let currentParent = [];
  const previousParents = [];
  function onValue(value) {
    if (Array.isArray(currentParent)) {
      currentParent.push(value);
    } else if (currentProperty !== null) {
      currentParent[currentProperty] = value;
    }
  }
  const visitor = {
    onObjectBegin: () => {
      const object2 = {};
      onValue(object2);
      previousParents.push(currentParent);
      currentParent = object2;
      currentProperty = null;
    },
    onObjectProperty: (name) => {
      currentProperty = name;
    },
    onObjectEnd: () => {
      currentParent = previousParents.pop();
    },
    onArrayBegin: () => {
      const array = [];
      onValue(array);
      previousParents.push(currentParent);
      currentParent = array;
      currentProperty = null;
    },
    onArrayEnd: () => {
      currentParent = previousParents.pop();
    },
    onLiteralValue: onValue,
    onError: (error, offset, length) => {
      errors.push({ error, offset, length });
    }
  };
  visit(text, visitor, options);
  return currentParent[0];
}
function parseTree(text, errors = [], options = ParseOptions.DEFAULT) {
  let currentParent = { type: "array", offset: -1, length: -1, children: [], parent: void 0 };
  function ensurePropertyComplete(endOffset) {
    if (currentParent.type === "property") {
      currentParent.length = endOffset - currentParent.offset;
      currentParent = currentParent.parent;
    }
  }
  function onValue(valueNode) {
    currentParent.children.push(valueNode);
    return valueNode;
  }
  const visitor = {
    onObjectBegin: (offset) => {
      currentParent = onValue({ type: "object", offset, length: -1, parent: currentParent, children: [] });
    },
    onObjectProperty: (name, offset, length) => {
      currentParent = onValue({ type: "property", offset, length: -1, parent: currentParent, children: [] });
      currentParent.children.push({ type: "string", value: name, offset, length, parent: currentParent });
    },
    onObjectEnd: (offset, length) => {
      ensurePropertyComplete(offset + length);
      currentParent.length = offset + length - currentParent.offset;
      currentParent = currentParent.parent;
      ensurePropertyComplete(offset + length);
    },
    onArrayBegin: (offset, length) => {
      currentParent = onValue({ type: "array", offset, length: -1, parent: currentParent, children: [] });
    },
    onArrayEnd: (offset, length) => {
      currentParent.length = offset + length - currentParent.offset;
      currentParent = currentParent.parent;
      ensurePropertyComplete(offset + length);
    },
    onLiteralValue: (value, offset, length) => {
      onValue({ type: getNodeType(value), offset, length, parent: currentParent, value });
      ensurePropertyComplete(offset + length);
    },
    onSeparator: (sep2, offset, length) => {
      if (currentParent.type === "property") {
        if (sep2 === ":") {
          currentParent.colonOffset = offset;
        } else if (sep2 === ",") {
          ensurePropertyComplete(offset);
        }
      }
    },
    onError: (error, offset, length) => {
      errors.push({ error, offset, length });
    }
  };
  visit(text, visitor, options);
  const result = currentParent.children[0];
  if (result) {
    delete result.parent;
  }
  return result;
}
function findNodeAtLocation(root, path) {
  if (!root) {
    return void 0;
  }
  let node = root;
  for (let segment of path) {
    if (typeof segment === "string") {
      if (node.type !== "object" || !Array.isArray(node.children)) {
        return void 0;
      }
      let found = false;
      for (const propertyNode of node.children) {
        if (Array.isArray(propertyNode.children) && propertyNode.children[0].value === segment && propertyNode.children.length === 2) {
          node = propertyNode.children[1];
          found = true;
          break;
        }
      }
      if (!found) {
        return void 0;
      }
    } else {
      const index = segment;
      if (node.type !== "array" || index < 0 || !Array.isArray(node.children) || index >= node.children.length) {
        return void 0;
      }
      node = node.children[index];
    }
  }
  return node;
}
function visit(text, visitor, options = ParseOptions.DEFAULT) {
  const _scanner = createScanner(text, false);
  const _jsonPath = [];
  let suppressedCallbacks = 0;
  function toNoArgVisit(visitFunction) {
    return visitFunction ? () => suppressedCallbacks === 0 && visitFunction(_scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter()) : () => true;
  }
  function toOneArgVisit(visitFunction) {
    return visitFunction ? (arg) => suppressedCallbacks === 0 && visitFunction(arg, _scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter()) : () => true;
  }
  function toOneArgVisitWithPath(visitFunction) {
    return visitFunction ? (arg) => suppressedCallbacks === 0 && visitFunction(arg, _scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter(), () => _jsonPath.slice()) : () => true;
  }
  function toBeginVisit(visitFunction) {
    return visitFunction ? () => {
      if (suppressedCallbacks > 0) {
        suppressedCallbacks++;
      } else {
        let cbReturn = visitFunction(_scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter(), () => _jsonPath.slice());
        if (cbReturn === false) {
          suppressedCallbacks = 1;
        }
      }
    } : () => true;
  }
  function toEndVisit(visitFunction) {
    return visitFunction ? () => {
      if (suppressedCallbacks > 0) {
        suppressedCallbacks--;
      }
      if (suppressedCallbacks === 0) {
        visitFunction(_scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter());
      }
    } : () => true;
  }
  const onObjectBegin = toBeginVisit(visitor.onObjectBegin), onObjectProperty = toOneArgVisitWithPath(visitor.onObjectProperty), onObjectEnd = toEndVisit(visitor.onObjectEnd), onArrayBegin = toBeginVisit(visitor.onArrayBegin), onArrayEnd = toEndVisit(visitor.onArrayEnd), onLiteralValue = toOneArgVisitWithPath(visitor.onLiteralValue), onSeparator = toOneArgVisit(visitor.onSeparator), onComment = toNoArgVisit(visitor.onComment), onError = toOneArgVisit(visitor.onError);
  const disallowComments = options && options.disallowComments;
  const allowTrailingComma = options && options.allowTrailingComma;
  function scanNext() {
    while (true) {
      const token = _scanner.scan();
      switch (_scanner.getTokenError()) {
        case 4:
          handleError(
            14
            /* ParseErrorCode.InvalidUnicode */
          );
          break;
        case 5:
          handleError(
            15
            /* ParseErrorCode.InvalidEscapeCharacter */
          );
          break;
        case 3:
          handleError(
            13
            /* ParseErrorCode.UnexpectedEndOfNumber */
          );
          break;
        case 1:
          if (!disallowComments) {
            handleError(
              11
              /* ParseErrorCode.UnexpectedEndOfComment */
            );
          }
          break;
        case 2:
          handleError(
            12
            /* ParseErrorCode.UnexpectedEndOfString */
          );
          break;
        case 6:
          handleError(
            16
            /* ParseErrorCode.InvalidCharacter */
          );
          break;
      }
      switch (token) {
        case 12:
        case 13:
          if (disallowComments) {
            handleError(
              10
              /* ParseErrorCode.InvalidCommentToken */
            );
          } else {
            onComment();
          }
          break;
        case 16:
          handleError(
            1
            /* ParseErrorCode.InvalidSymbol */
          );
          break;
        case 15:
        case 14:
          break;
        default:
          return token;
      }
    }
  }
  function handleError(error, skipUntilAfter = [], skipUntil = []) {
    onError(error);
    if (skipUntilAfter.length + skipUntil.length > 0) {
      let token = _scanner.getToken();
      while (token !== 17) {
        if (skipUntilAfter.indexOf(token) !== -1) {
          scanNext();
          break;
        } else if (skipUntil.indexOf(token) !== -1) {
          break;
        }
        token = scanNext();
      }
    }
  }
  function parseString2(isValue) {
    const value = _scanner.getTokenValue();
    if (isValue) {
      onLiteralValue(value);
    } else {
      onObjectProperty(value);
      _jsonPath.push(value);
    }
    scanNext();
    return true;
  }
  function parseLiteral() {
    switch (_scanner.getToken()) {
      case 11:
        const tokenValue = _scanner.getTokenValue();
        let value = Number(tokenValue);
        if (isNaN(value)) {
          handleError(
            2
            /* ParseErrorCode.InvalidNumberFormat */
          );
          value = 0;
        }
        onLiteralValue(value);
        break;
      case 7:
        onLiteralValue(null);
        break;
      case 8:
        onLiteralValue(true);
        break;
      case 9:
        onLiteralValue(false);
        break;
      default:
        return false;
    }
    scanNext();
    return true;
  }
  function parseProperty() {
    if (_scanner.getToken() !== 10) {
      handleError(3, [], [
        2,
        5
        /* SyntaxKind.CommaToken */
      ]);
      return false;
    }
    parseString2(false);
    if (_scanner.getToken() === 6) {
      onSeparator(":");
      scanNext();
      if (!parseValue()) {
        handleError(4, [], [
          2,
          5
          /* SyntaxKind.CommaToken */
        ]);
      }
    } else {
      handleError(5, [], [
        2,
        5
        /* SyntaxKind.CommaToken */
      ]);
    }
    _jsonPath.pop();
    return true;
  }
  function parseObject() {
    onObjectBegin();
    scanNext();
    let needsComma = false;
    while (_scanner.getToken() !== 2 && _scanner.getToken() !== 17) {
      if (_scanner.getToken() === 5) {
        if (!needsComma) {
          handleError(4, [], []);
        }
        onSeparator(",");
        scanNext();
        if (_scanner.getToken() === 2 && allowTrailingComma) {
          break;
        }
      } else if (needsComma) {
        handleError(6, [], []);
      }
      if (!parseProperty()) {
        handleError(4, [], [
          2,
          5
          /* SyntaxKind.CommaToken */
        ]);
      }
      needsComma = true;
    }
    onObjectEnd();
    if (_scanner.getToken() !== 2) {
      handleError(7, [
        2
        /* SyntaxKind.CloseBraceToken */
      ], []);
    } else {
      scanNext();
    }
    return true;
  }
  function parseArray2() {
    onArrayBegin();
    scanNext();
    let isFirstElement = true;
    let needsComma = false;
    while (_scanner.getToken() !== 4 && _scanner.getToken() !== 17) {
      if (_scanner.getToken() === 5) {
        if (!needsComma) {
          handleError(4, [], []);
        }
        onSeparator(",");
        scanNext();
        if (_scanner.getToken() === 4 && allowTrailingComma) {
          break;
        }
      } else if (needsComma) {
        handleError(6, [], []);
      }
      if (isFirstElement) {
        _jsonPath.push(0);
        isFirstElement = false;
      } else {
        _jsonPath[_jsonPath.length - 1]++;
      }
      if (!parseValue()) {
        handleError(4, [], [
          4,
          5
          /* SyntaxKind.CommaToken */
        ]);
      }
      needsComma = true;
    }
    onArrayEnd();
    if (!isFirstElement) {
      _jsonPath.pop();
    }
    if (_scanner.getToken() !== 4) {
      handleError(8, [
        4
        /* SyntaxKind.CloseBracketToken */
      ], []);
    } else {
      scanNext();
    }
    return true;
  }
  function parseValue() {
    switch (_scanner.getToken()) {
      case 3:
        return parseArray2();
      case 1:
        return parseObject();
      case 10:
        return parseString2(true);
      default:
        return parseLiteral();
    }
  }
  scanNext();
  if (_scanner.getToken() === 17) {
    if (options.allowEmptyContent) {
      return true;
    }
    handleError(4, [], []);
    return false;
  }
  if (!parseValue()) {
    handleError(4, [], []);
    return false;
  }
  if (_scanner.getToken() !== 17) {
    handleError(9, [], []);
  }
  return true;
}
function getNodeType(value) {
  switch (typeof value) {
    case "boolean":
      return "boolean";
    case "number":
      return "number";
    case "string":
      return "string";
    case "object": {
      if (!value) {
        return "null";
      } else if (Array.isArray(value)) {
        return "array";
      }
      return "object";
    }
    default:
      return "null";
  }
}

// node_modules/jsonc-parser/lib/esm/impl/edit.js
function setProperty(text, originalPath, value, options) {
  const path = originalPath.slice();
  const errors = [];
  const root = parseTree(text, errors);
  let parent = void 0;
  let lastSegment = void 0;
  while (path.length > 0) {
    lastSegment = path.pop();
    parent = findNodeAtLocation(root, path);
    if (parent === void 0 && value !== void 0) {
      if (typeof lastSegment === "string") {
        value = { [lastSegment]: value };
      } else {
        value = [value];
      }
    } else {
      break;
    }
  }
  if (!parent) {
    if (value === void 0) {
      throw new Error("Can not delete in empty document");
    }
    return withFormatting(text, { offset: root ? root.offset : 0, length: root ? root.length : 0, content: JSON.stringify(value) }, options);
  } else if (parent.type === "object" && typeof lastSegment === "string" && Array.isArray(parent.children)) {
    const existing = findNodeAtLocation(parent, [lastSegment]);
    if (existing !== void 0) {
      if (value === void 0) {
        if (!existing.parent) {
          throw new Error("Malformed AST");
        }
        const propertyIndex = parent.children.indexOf(existing.parent);
        let removeBegin;
        let removeEnd = existing.parent.offset + existing.parent.length;
        if (propertyIndex > 0) {
          let previous = parent.children[propertyIndex - 1];
          removeBegin = previous.offset + previous.length;
        } else {
          removeBegin = parent.offset + 1;
          if (parent.children.length > 1) {
            let next = parent.children[1];
            removeEnd = next.offset;
          }
        }
        return withFormatting(text, { offset: removeBegin, length: removeEnd - removeBegin, content: "" }, options);
      } else {
        return withFormatting(text, { offset: existing.offset, length: existing.length, content: JSON.stringify(value) }, options);
      }
    } else {
      if (value === void 0) {
        return [];
      }
      const newProperty = `${JSON.stringify(lastSegment)}: ${JSON.stringify(value)}`;
      const index = options.getInsertionIndex ? options.getInsertionIndex(parent.children.map((p) => p.children[0].value)) : parent.children.length;
      let edit;
      if (index > 0) {
        let previous = parent.children[index - 1];
        edit = { offset: previous.offset + previous.length, length: 0, content: "," + newProperty };
      } else if (parent.children.length === 0) {
        edit = { offset: parent.offset + 1, length: 0, content: newProperty };
      } else {
        edit = { offset: parent.offset + 1, length: 0, content: newProperty + "," };
      }
      return withFormatting(text, edit, options);
    }
  } else if (parent.type === "array" && typeof lastSegment === "number" && Array.isArray(parent.children)) {
    const insertIndex = lastSegment;
    if (insertIndex === -1) {
      const newProperty = `${JSON.stringify(value)}`;
      let edit;
      if (parent.children.length === 0) {
        edit = { offset: parent.offset + 1, length: 0, content: newProperty };
      } else {
        const previous = parent.children[parent.children.length - 1];
        edit = { offset: previous.offset + previous.length, length: 0, content: "," + newProperty };
      }
      return withFormatting(text, edit, options);
    } else if (value === void 0 && parent.children.length >= 0) {
      const removalIndex = lastSegment;
      const toRemove = parent.children[removalIndex];
      let edit;
      if (parent.children.length === 1) {
        edit = { offset: parent.offset + 1, length: parent.length - 2, content: "" };
      } else if (parent.children.length - 1 === removalIndex) {
        let previous = parent.children[removalIndex - 1];
        let offset = previous.offset + previous.length;
        let parentEndOffset = parent.offset + parent.length;
        edit = { offset, length: parentEndOffset - 2 - offset, content: "" };
      } else {
        edit = { offset: toRemove.offset, length: parent.children[removalIndex + 1].offset - toRemove.offset, content: "" };
      }
      return withFormatting(text, edit, options);
    } else if (value !== void 0) {
      let edit;
      const newProperty = `${JSON.stringify(value)}`;
      if (!options.isArrayInsertion && parent.children.length > lastSegment) {
        const toModify = parent.children[lastSegment];
        edit = { offset: toModify.offset, length: toModify.length, content: newProperty };
      } else if (parent.children.length === 0 || lastSegment === 0) {
        edit = { offset: parent.offset + 1, length: 0, content: parent.children.length === 0 ? newProperty : newProperty + "," };
      } else {
        const index = lastSegment > parent.children.length ? parent.children.length : lastSegment;
        const previous = parent.children[index - 1];
        edit = { offset: previous.offset + previous.length, length: 0, content: "," + newProperty };
      }
      return withFormatting(text, edit, options);
    } else {
      throw new Error(`Can not ${value === void 0 ? "remove" : options.isArrayInsertion ? "insert" : "modify"} Array index ${insertIndex} as length is not sufficient`);
    }
  } else {
    throw new Error(`Can not add ${typeof lastSegment !== "number" ? "index" : "property"} to parent of type ${parent.type}`);
  }
}
function withFormatting(text, edit, options) {
  if (!options.formattingOptions) {
    return [edit];
  }
  let newText = applyEdit(text, edit);
  let begin = edit.offset;
  let end = edit.offset + edit.content.length;
  if (edit.length === 0 || edit.content.length === 0) {
    while (begin > 0 && !isEOL(newText, begin - 1)) {
      begin--;
    }
    while (end < newText.length && !isEOL(newText, end)) {
      end++;
    }
  }
  const edits = format(newText, { offset: begin, length: end - begin }, { ...options.formattingOptions, keepLines: false });
  for (let i = edits.length - 1; i >= 0; i--) {
    const edit2 = edits[i];
    newText = applyEdit(newText, edit2);
    begin = Math.min(begin, edit2.offset);
    end = Math.max(end, edit2.offset + edit2.length);
    end += edit2.content.length - edit2.length;
  }
  const editLength = text.length - (newText.length - end) - begin;
  return [{ offset: begin, length: editLength, content: newText.substring(begin, end) }];
}
function applyEdit(text, edit) {
  return text.substring(0, edit.offset) + edit.content + text.substring(edit.offset + edit.length);
}

// node_modules/jsonc-parser/lib/esm/main.js
var ScanError;
(function(ScanError2) {
  ScanError2[ScanError2["None"] = 0] = "None";
  ScanError2[ScanError2["UnexpectedEndOfComment"] = 1] = "UnexpectedEndOfComment";
  ScanError2[ScanError2["UnexpectedEndOfString"] = 2] = "UnexpectedEndOfString";
  ScanError2[ScanError2["UnexpectedEndOfNumber"] = 3] = "UnexpectedEndOfNumber";
  ScanError2[ScanError2["InvalidUnicode"] = 4] = "InvalidUnicode";
  ScanError2[ScanError2["InvalidEscapeCharacter"] = 5] = "InvalidEscapeCharacter";
  ScanError2[ScanError2["InvalidCharacter"] = 6] = "InvalidCharacter";
})(ScanError || (ScanError = {}));
var SyntaxKind;
(function(SyntaxKind2) {
  SyntaxKind2[SyntaxKind2["OpenBraceToken"] = 1] = "OpenBraceToken";
  SyntaxKind2[SyntaxKind2["CloseBraceToken"] = 2] = "CloseBraceToken";
  SyntaxKind2[SyntaxKind2["OpenBracketToken"] = 3] = "OpenBracketToken";
  SyntaxKind2[SyntaxKind2["CloseBracketToken"] = 4] = "CloseBracketToken";
  SyntaxKind2[SyntaxKind2["CommaToken"] = 5] = "CommaToken";
  SyntaxKind2[SyntaxKind2["ColonToken"] = 6] = "ColonToken";
  SyntaxKind2[SyntaxKind2["NullKeyword"] = 7] = "NullKeyword";
  SyntaxKind2[SyntaxKind2["TrueKeyword"] = 8] = "TrueKeyword";
  SyntaxKind2[SyntaxKind2["FalseKeyword"] = 9] = "FalseKeyword";
  SyntaxKind2[SyntaxKind2["StringLiteral"] = 10] = "StringLiteral";
  SyntaxKind2[SyntaxKind2["NumericLiteral"] = 11] = "NumericLiteral";
  SyntaxKind2[SyntaxKind2["LineCommentTrivia"] = 12] = "LineCommentTrivia";
  SyntaxKind2[SyntaxKind2["BlockCommentTrivia"] = 13] = "BlockCommentTrivia";
  SyntaxKind2[SyntaxKind2["LineBreakTrivia"] = 14] = "LineBreakTrivia";
  SyntaxKind2[SyntaxKind2["Trivia"] = 15] = "Trivia";
  SyntaxKind2[SyntaxKind2["Unknown"] = 16] = "Unknown";
  SyntaxKind2[SyntaxKind2["EOF"] = 17] = "EOF";
})(SyntaxKind || (SyntaxKind = {}));
var parse2 = parse;
var parseTree2 = parseTree;
var ParseErrorCode;
(function(ParseErrorCode2) {
  ParseErrorCode2[ParseErrorCode2["InvalidSymbol"] = 1] = "InvalidSymbol";
  ParseErrorCode2[ParseErrorCode2["InvalidNumberFormat"] = 2] = "InvalidNumberFormat";
  ParseErrorCode2[ParseErrorCode2["PropertyNameExpected"] = 3] = "PropertyNameExpected";
  ParseErrorCode2[ParseErrorCode2["ValueExpected"] = 4] = "ValueExpected";
  ParseErrorCode2[ParseErrorCode2["ColonExpected"] = 5] = "ColonExpected";
  ParseErrorCode2[ParseErrorCode2["CommaExpected"] = 6] = "CommaExpected";
  ParseErrorCode2[ParseErrorCode2["CloseBraceExpected"] = 7] = "CloseBraceExpected";
  ParseErrorCode2[ParseErrorCode2["CloseBracketExpected"] = 8] = "CloseBracketExpected";
  ParseErrorCode2[ParseErrorCode2["EndOfFileExpected"] = 9] = "EndOfFileExpected";
  ParseErrorCode2[ParseErrorCode2["InvalidCommentToken"] = 10] = "InvalidCommentToken";
  ParseErrorCode2[ParseErrorCode2["UnexpectedEndOfComment"] = 11] = "UnexpectedEndOfComment";
  ParseErrorCode2[ParseErrorCode2["UnexpectedEndOfString"] = 12] = "UnexpectedEndOfString";
  ParseErrorCode2[ParseErrorCode2["UnexpectedEndOfNumber"] = 13] = "UnexpectedEndOfNumber";
  ParseErrorCode2[ParseErrorCode2["InvalidUnicode"] = 14] = "InvalidUnicode";
  ParseErrorCode2[ParseErrorCode2["InvalidEscapeCharacter"] = 15] = "InvalidEscapeCharacter";
  ParseErrorCode2[ParseErrorCode2["InvalidCharacter"] = 16] = "InvalidCharacter";
})(ParseErrorCode || (ParseErrorCode = {}));
function modify(text, path, value, options) {
  return setProperty(text, path, value, options);
}
function applyEdits(text, edits) {
  let sortedEdits = edits.slice(0).sort((a, b) => {
    const diff = a.offset - b.offset;
    if (diff === 0) {
      return a.length - b.length;
    }
    return diff;
  });
  let lastModifiedOffset = text.length;
  for (let i = sortedEdits.length - 1; i >= 0; i--) {
    let e = sortedEdits[i];
    if (e.offset + e.length <= lastModifiedOffset) {
      text = applyEdit(text, e);
    } else {
      throw new Error("Overlapping edit");
    }
    lastModifiedOffset = e.offset;
  }
  return text;
}

// src/env.ts
function resolveEnv() {
  const isolated = !!process.env.TOKENPILOT_HOME;
  const home = process.env.TOKENPILOT_HOME || process.env.HOME || homedir();
  const claudeDir = process.env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  const codexDir = process.env.CODEX_HOME || join(home, ".codex");
  const xdg = process.env.XDG_CONFIG_HOME || join(home, ".config");
  const opencodeDir = process.env.OPENCODE_CONFIG_DIR || join(xdg, "opencode");
  const ccSwitchDir = join(home, ".cc-switch");
  const rtkSupportDir = join(home, "Library/Application Support/rtk");
  const fromPath = (process.env.PATH || "").split(delimiter).filter((p) => p && isAbsolute(p));
  const extra = [
    join(home, ".local/bin"),
    join(home, ".opencode/bin"),
    join(home, ".claude/local"),
    join(home, ".npm-global/bin"),
    join(home, ".bun/bin"),
    join(home, ".cargo/bin"),
    // When TOKENPILOT_HOME is set (isolated samples/tests), do not fall back to this
    // machine's global install locations; only the injected PATH and that home are used.
    ...isolated ? [] : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
  ];
  const pathDirs = [.../* @__PURE__ */ new Set([...fromPath, ...extra])];
  return { home, claudeDir, codexDir, opencodeDir, ccSwitchDir, rtkSupportDir, pathDirs };
}
function displayPath(env, p) {
  if (!p) return "";
  if (p === env.home) return "~";
  if (p.startsWith(env.home + sep)) return "~" + p.slice(env.home.length);
  return p;
}
function findExecutable(env, name, extra = []) {
  const candidates = [
    ...env.pathDirs.map((d) => join(d, name)),
    ...extra
  ];
  for (const p of candidates) {
    if (!isAbsolute(p)) continue;
    try {
      const st = fs.statSync(p);
      if (!st.isFile()) continue;
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
    }
  }
  return "";
}
function toolEnv(extra) {
  return {
    ...process.env,
    NO_COLOR: "1",
    CI: "1",
    RTK_TELEMETRY_DISABLED: "1",
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ...extra
  };
}
function exec(bin, args, opts = {}) {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? 4e3;
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, {
        cwd: opts.cwd,
        env: opts.env ?? toolEnv(),
        stdio: ["pipe", "pipe", "pipe"]
      });
    } catch {
      resolve({ ok: false, code: null, stdout: "", stderr: "", error: "spawn", ms: 0 });
      return;
    }
    let out = "";
    let err = "";
    let done = false;
    let timedOut = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ...r, ms: Date.now() - started });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {
      }
      finish({ ok: false, code: null, stdout: out, stderr: err, error: "timeout" });
    }, Math.max(200, timeoutMs));
    child.stdout?.on("data", (d) => {
      if (out.length < 1024 * 1024) out += d.toString("utf8");
    });
    child.stderr?.on("data", (d) => {
      if (err.length < 200 * 1024) err += d.toString("utf8");
    });
    child.on("error", () => {
      if (timedOut) return;
      finish({ ok: false, code: null, stdout: out, stderr: err, error: "spawn" });
    });
    child.on("close", (code, signal) => {
      if (timedOut) return;
      finish({
        ok: code === 0,
        code,
        signal: signal ?? void 0,
        stdout: out,
        stderr: err,
        error: code === 0 ? void 0 : "exit"
      });
    });
    try {
      child.stdin?.on("error", () => {
      });
      if (opts.input !== void 0) child.stdin?.end(opts.input);
      else child.stdin?.end();
    } catch {
    }
  });
}
async function toolInfo(name, path) {
  if (!path) return { name, path: "", version: "", semver: null };
  const r = await exec(path, ["--version"], { timeoutMs: 3500 });
  const text = (r.stdout || "") + "\n" + (r.stderr || "");
  const parsed = parseVersion(text);
  if (!parsed.version) {
    return {
      name,
      path,
      version: "",
      semver: null,
      error: r.error === "timeout" || r.error === "spawn" || r.error === "exit" ? r.error : "empty"
    };
  }
  return { name, path, version: parsed.version, semver: parsed.semver };
}
function parseVersion(text) {
  const m = text.match(/\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?/);
  if (!m) return { version: "", semver: null };
  const p = m[0].match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!p) return { version: "", semver: null };
  return {
    version: m[0],
    semver: { major: +p[1], minor: +p[2], patch: +(p[3] ?? 0), raw: m[0] }
  };
}
function cmpSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}
function minSemver(raw) {
  const p = parseVersion(raw);
  return p.semver ?? { major: 0, minor: 0, patch: 0, raw };
}
function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}
function readSafe(path) {
  try {
    const st = fs.lstatSync(path);
    if (!st.isFile())
      return { path, exists: true, raw: "", problem: "unsafe", detail: "\u4E0D\u662F\u666E\u901A\u6587\u4EF6\uFF08\u53EF\u80FD\u662F\u7B26\u53F7\u94FE\u63A5\u6216\u76EE\u5F55\uFF09" };
    if (st.size > 4 * 1024 * 1024)
      return { path, exists: true, raw: "", problem: "too_large", detail: "\u6587\u4EF6\u8D85\u8FC7 4 MB" };
    const uid = process.getuid?.();
    if (uid !== void 0 && st.uid !== uid)
      return { path, exists: true, raw: "", problem: "unsafe", detail: "\u6587\u4EF6\u6240\u6709\u8005\u4E0D\u662F\u5F53\u524D\u7528\u6237" };
    return { path, exists: true, raw: fs.readFileSync(path, "utf8") };
  } catch (e) {
    if (e?.code === "ENOENT") return { path, exists: false, raw: "" };
    return { path, exists: false, raw: "", problem: "read", detail: String(e?.code ?? "read") };
  }
}
function writeAtomic(path, content) {
  fs.mkdirSync(dirname(path), { recursive: true, mode: 448 });
  let mode = 384;
  try {
    const st = fs.lstatSync(path);
    if (st.isFile()) mode = st.mode & 511;
  } catch {
  }
  const tmp = join(
    dirname(path),
    "." + basename(path) + ".tokenpilot-" + randomBytes(6).toString("hex")
  );
  try {
    fs.writeFileSync(tmp, content, { flag: "wx", mode });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, path);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
    }
  }
}
function lineOf(raw, offset) {
  let line = 1;
  let col = 1;
  for (let i = 0; i < offset && i < raw.length; i++) {
    if (raw[i] === "\n") {
      line++;
      col = 1;
    } else col++;
  }
  return { line, col };
}
function duplicateKey(n) {
  if (!n) return null;
  if (n.type === "object") {
    const keys = (n.children ?? []).map((c) => c.children?.[0]?.value);
    const seen = /* @__PURE__ */ new Set();
    for (const k of keys) {
      if (typeof k === "string") {
        if (seen.has(k)) return k;
        seen.add(k);
      }
    }
  }
  for (const c of n.children ?? []) {
    const d = duplicateKey(c);
    if (d) return d;
  }
  return null;
}
function parseJsonc(raw) {
  const clean = raw.replace(/^\uFEFF/, "");
  const errors = [];
  const tree = parseTree2(clean, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) {
    const e = errors[0];
    const pos = lineOf(clean, e.offset);
    return { ok: false, raw, error: `\u7B2C ${pos.line} \u884C\u7B2C ${pos.col} \u5217` };
  }
  const dup = duplicateKey(tree);
  if (dup) return { ok: false, raw, error: `\u5B58\u5728\u91CD\u590D\u952E ${dup}` };
  const errors2 = [];
  let value;
  try {
    value = parse2(clean, errors2, { allowTrailingComma: true, disallowComments: false });
  } catch {
    return { ok: false, raw, error: "\u65E0\u6CD5\u89E3\u6790" };
  }
  if (errors2.length || value === void 0)
    return { ok: false, raw, error: "\u65E0\u6CD5\u89E3\u6790" };
  return { ok: true, value, raw };
}
function editJson(raw, keyPath, value) {
  const edits = modify(raw, keyPath, value, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" }
  });
  return applyEdits(raw, edits);
}
function probeTcp(port, timeoutMs = 700, host = "127.0.0.1") {
  return new Promise((resolve) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      resolve(false);
      return;
    }
    let settled = false;
    const sock = net.connect({ host, port });
    const done = (v) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
      }
      resolve(v);
    };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}
function httpGetJson(port, path, timeoutMs = 1200) {
  return new Promise((resolve) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      resolve({ status: 0, text: "", json: null });
      return;
    }
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        agent: false,
        headers: { Accept: "application/json" }
      },
      (res) => {
        let text = "";
        res.on("data", (c) => {
          text += c.toString("utf8");
          if (text.length > 64 * 1024) req.destroy();
        });
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
          }
          finish({ status: res.statusCode ?? 0, text, json });
        });
        res.on("error", () => finish({ status: 0, text: "", json: null }));
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish({ status: 0, text: "", json: null });
    });
    req.on("error", () => finish({ status: 0, text: "", json: null }));
    req.end();
  });
}
function parseLocalUrl(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:") return null;
    const host = u.hostname.toLowerCase();
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) return null;
    const port = u.port ? Number(u.port) : 80;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { port, host };
  } catch {
    return null;
  }
}
function shellQuote(p) {
  if (/^[\w./+@%-]+$/.test(p)) return p;
  return "'" + p.replace(/'/g, "'\\''") + "'";
}
function firstLine(text, max = 180) {
  const line = (text || "").split(/\r?\n/).find((l) => l.trim()) ?? "";
  return line.trim().slice(0, max);
}

// src/interception.ts
import { readdirSync } from "node:fs";
import { join as join2 } from "node:path";

// node_modules/smol-toml/dist/error.js
function getLineColFromPtr(string, ptr) {
  let lines = string.slice(0, ptr).split(/\r?\n/);
  return [lines.length, lines.pop().length + 1];
}
function makeCodeBlock(string, line, column) {
  let lines = string.split(/\r?\n/);
  let codeblock = "";
  let numberLen = (Math.log10(line + 1) | 0) + 1;
  for (let i = line - 1; i <= line + 1; i++) {
    let l = lines[i - 1];
    if (!l)
      continue;
    codeblock += i.toString().padEnd(numberLen, " ");
    codeblock += ":  ";
    codeblock += l;
    codeblock += "\n";
    if (i === line) {
      codeblock += " ".repeat(numberLen + column + 2);
      codeblock += "^\n";
    }
  }
  return codeblock;
}
var TomlError = class _TomlError extends Error {
  line;
  column;
  codeblock;
  constructor(message, options) {
    const [line, column] = getLineColFromPtr(options.toml, options.ptr);
    const codeblock = makeCodeBlock(options.toml, line, column);
    super(`Invalid TOML document: ${message}

${codeblock}`, options);
    this.line = line;
    this.column = column;
    this.codeblock = codeblock;
  }
  /** @internal */
  static x(message, ctx, ptr) {
    throw new _TomlError(message, { toml: ctx.s, ptr: ptr ?? ctx.p });
  }
};

// node_modules/smol-toml/dist/primitive.js
function parseString(ctx) {
  let startPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p++);
  let first = c;
  let isLiteral = c === 39;
  let isMultiline = c === ctx.s.charCodeAt(ctx.p) && c === ctx.s.charCodeAt(ctx.p + 1);
  if (isMultiline) {
    if ((c = ctx.s.charCodeAt(ctx.p += 2)) === 10)
      ctx.p++;
    else if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)
      ctx.p += 2;
  }
  let parsed = "";
  let sliceStart = ctx.p;
  let state = 0;
  for (; ctx.p < ctx.s.length; ctx.p++) {
    c = ctx.s.charCodeAt(ctx.p);
    if (isMultiline && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)) {
      state = state && 3;
    } else if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in strings", ctx);
    } else if ((!state || state === 3) && c === first && (!isMultiline || ctx.s.charCodeAt(ctx.p + 1) === first && ctx.s.charCodeAt(ctx.p + 2) === first)) {
      if (isMultiline) {
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
      }
      if (!state) {
        let s = ctx.s.slice(sliceStart, ctx.p);
        parsed = parsed ? parsed + s : s;
      }
      ctx.p += isMultiline ? 3 : 1;
      return parsed;
    } else if (!state) {
      if (!isLiteral && c === 92) {
        parsed += ctx.s.slice(sliceStart, sliceStart = ctx.p);
        state = 1;
      }
    } else if (state === 1) {
      if (c === 120 || c === 117 || c === 85) {
        let errPtr = ctx.p++ - 1;
        let value = 0;
        let len = c === 120 ? 2 : c === 117 ? 4 : 8;
        for (let j = 0; j < len; j++, ctx.p++) {
          let hex = ctx.s.charCodeAt(ctx.p);
          let digit = (
            /* 0-9 */
            hex >= 48 && hex <= 57 ? hex - 48 : (
              /* A-F */
              hex >= 65 && hex <= 70 ? hex - 65 + 10 : (
                /* a-f */
                hex >= 97 && hex <= 102 ? hex - 97 + 10 : -1
              )
            )
          );
          if (digit < 0)
            TomlError.x("invalid non-hex character in unicode escape", ctx);
          value = value << 4 | digit;
        }
        if (value < 0 || value > 1114111 || value >= 55296 && value <= 57343) {
          TomlError.x("invalid unicode escape", ctx, errPtr);
        }
        parsed += String.fromCodePoint(value);
        sliceStart = ctx.p--;
        state = 0;
      } else if (isMultiline && (c === 32 || c === 9)) {
        state = 2;
      } else {
        if (c === 98)
          parsed += "\b";
        else if (c === 116)
          parsed += "	";
        else if (c === 110)
          parsed += "\n";
        else if (c === 102)
          parsed += "\f";
        else if (c === 114)
          parsed += "\r";
        else if (c === 101)
          parsed += "\x1B";
        else if (c === 34)
          parsed += '"';
        else if (c === 92)
          parsed += "\\";
        else
          TomlError.x("unrecognised escape sequence", ctx);
        sliceStart = ctx.p + 1;
        state = 0;
      }
    } else if (c !== 32 && c !== 9) {
      if (state === 2)
        TomlError.x("invalid escape: only line-ending whitespace may be escaped", ctx, sliceStart);
      state = !isLiteral && c === 92 ? 1 : 0;
      sliceStart = ctx.p;
    }
  }
  TomlError.x("unfinished string", ctx, startPtr);
}

// node_modules/smol-toml/dist/date.js
var DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})?[Tt ]?(?:(\d{2}):\d{2}(?::\d{2}(?:\.\d+)?)?)?(Z|z|[-+]\d{2}:\d{2})?$/i;
var TomlDate = class _TomlDate extends Date {
  #hasDate = false;
  #hasTime = false;
  #offset = null;
  constructor(date, fasttype, unsafeDelim) {
    let hasDate = true;
    let hasTime = true;
    let offset = "Z";
    let c;
    if (typeof date === "string") {
      if (fasttype)
        prep: {
          if (fasttype < 3) {
            if (+date.slice(11, 13) > 23) {
              date = "";
              break prep;
            }
            if (fasttype === 2) {
              offset = null;
              date += "Z";
            } else if ((c = date.charCodeAt(date.length - 1)) !== 90 && c !== 122) {
              offset = date.slice(date.length - 6);
            }
            if (unsafeDelim)
              date = date.slice(0, 10) + "T" + date.slice(11);
          } else if (fasttype === 4) {
            date = +date.slice(0, 2) > 23 ? "" : `0000-01-01T${date}Z`;
          }
          hasDate = fasttype !== 4;
          hasTime = fasttype !== 3;
        }
      else {
        let match = date.match(DATE_TIME_RE);
        if (match) {
          if (!match[1]) {
            hasDate = false;
            date = `0000-01-01T${date}`;
          }
          hasTime = !!match[2];
          hasTime && date[10] === " " && (date = date.replace(" ", "T"));
          if (match[2] && +match[2] > 23) {
            date = "";
          } else {
            offset = match[3] || null;
            if (!offset && hasTime)
              date += "Z";
          }
        } else {
          date = "";
        }
      }
    }
    super(date);
    if (!isNaN(this.getTime())) {
      this.#hasDate = hasDate;
      this.#hasTime = hasTime;
      this.#offset = offset;
    }
  }
  isDateTime() {
    return this.#hasDate && this.#hasTime;
  }
  isLocal() {
    return !this.#hasDate || !this.#hasTime || !this.#offset;
  }
  isDate() {
    return this.#hasDate && !this.#hasTime;
  }
  isTime() {
    return this.#hasTime && !this.#hasDate;
  }
  isValid() {
    return this.#hasDate || this.#hasTime;
  }
  toISOString() {
    let iso = super.toISOString();
    if (this.isDate())
      return iso.slice(0, 10);
    if (this.isTime())
      return iso.slice(11, 23);
    if (this.#offset === null)
      return iso.slice(0, -1);
    if (this.#offset === "Z" || this.#offset === "z")
      return iso;
    let offset = +this.#offset.slice(1, 3) * 60 + +this.#offset.slice(4, 6);
    offset = this.#offset[0] === "-" ? offset : -offset;
    let offsetDate = new Date(this.getTime() - offset * 6e4);
    return offsetDate.toISOString().slice(0, -1) + this.#offset;
  }
  static wrapAsOffsetDateTime(jsDate, offset = "Z") {
    let date = new _TomlDate(jsDate);
    date.#offset = offset;
    return date;
  }
  static wrapAsLocalDateTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#offset = null;
    return date;
  }
  static wrapAsLocalDate(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasTime = false;
    date.#offset = null;
    return date;
  }
  static wrapAsLocalTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasDate = false;
    date.#offset = null;
    return date;
  }
};

// node_modules/smol-toml/dist/extract.js
function isDigit2(char, base = 10) {
  return base === 16 ? char > 47 && char < 58 || char > 64 && char < 71 || char > 96 && char < 103 : char > 47 && char < 48 + base;
}
function isEndOfValue(char, delim) {
  return char === 32 || char === 9 || char === 10 || char === 13 || // Structure end or next value delimiter
  delim && (char === delim || char === 44) || // Comment
  char === 35;
}
function extractValue(ctx, end) {
  let errPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p);
  if (c === 91 || c === 123) {
    ctx.d-- || TomlError.x("document contains excessively nested structures. aborting.", ctx);
    let value = c === 91 ? parseArray(ctx) : parseInlineTable(ctx);
    ctx.d++;
    return value;
  }
  if (c === 34 || c === 39) {
    return parseString(ctx);
  }
  if (c === 116) {
    if (ctx.s.charCodeAt(++ctx.p) !== 114 || ctx.s.charCodeAt(++ctx.p) !== 117 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, true;
  }
  if (c === 102) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 108 || ctx.s.charCodeAt(++ctx.p) !== 115 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, false;
  }
  if (c === 43 || c === 45) {
    return parseNumber(ctx, ctx.p, ctx.s.charCodeAt(++ctx.p), 44 - c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 4) === 45 && ctx.s.charCodeAt(ctx.p + 7) === 45) {
    return parseDate(ctx, c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 2) === 58) {
    return parseTime(ctx, c, end);
  }
  return parseNumber(ctx, ctx.p, c, 0, end);
}
function parseNumber(ctx, startPtr, startChr, sign, endChr) {
  let c = startChr;
  let state = 0;
  let hasUnderscores = false;
  if (c === 105) {
    if (ctx.s.charCodeAt(++ctx.p) !== 110 || ctx.s.charCodeAt(++ctx.p) !== 102)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, (sign || 1) / 0;
  }
  if (c === 110) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 110)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, NaN;
  }
  if (c === 48) {
    if (++ctx.p >= ctx.s.length || isEndOfValue(c = ctx.s.charCodeAt(ctx.p), endChr))
      return ctx.bi === true ? 0n : 0;
    if (!sign) {
      if (c === 120)
        return parseIntegerBaseN(ctx, startPtr, 16, endChr);
      else if (c === 98)
        return parseIntegerBaseN(ctx, startPtr, 2, endChr);
      else if (c === 111)
        return parseIntegerBaseN(ctx, startPtr, 8, endChr);
    }
    if (c === 46)
      state = 2;
    else if (c === 101 || c === 69)
      state = 4;
    else
      TomlError.x("illegal leading zero", ctx, startPtr);
  } else if (!isDigit2(c))
    TomlError.x("invalid value", ctx, startPtr);
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (!state)
      state = 1;
    if (c === 95) {
      if (!(state & 1))
        TomlError.x("illegal underscore", ctx);
      state += 11;
      hasUnderscores = true;
    } else if (state === 1 && c === 46)
      state = 2;
    else if ((state === 1 || state === 3) && (c === 101 || c === 69))
      state = 4;
    else if (state === 4 && (c === 43 || c === 45)) {
      state = 6;
    } else if (!isDigit2(c))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (state > 9)
      state -= 11;
    else if (!(state & 1))
      state++;
  }
  if (!state) {
    let val = (startChr - 48) * (sign || 1);
    return ctx.bi === true ? BigInt(val) : val;
  }
  if (!(state & 1))
    TomlError.x("unfinished numeric value", ctx, startPtr);
  let str = ctx.s.slice(startPtr, ctx.p);
  if (hasUnderscores)
    str = str.replaceAll("_", "");
  return state > 1 ? parseFloat(str) : parseInteger(ctx, str, 10, startPtr);
}
function parseIntegerBaseN(ctx, startPtr, base, endChr) {
  let c, underscore = 1;
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (c === 95) {
      if (underscore & 1)
        TomlError.x("illegal underscore", ctx);
      underscore = 3;
    } else if (!isDigit2(c, base))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (underscore & 1)
      underscore--;
  }
  if (underscore & 1)
    TomlError.x("unfinished numeric value", ctx);
  let str = ctx.s.slice(startPtr + 2, ctx.p);
  if (underscore)
    str = str.replaceAll("_", "");
  return parseInteger(ctx, str, base, startPtr);
}
function parseInteger(ctx, str, base, startPtr) {
  if (ctx.bi !== true)
    int: {
      let val = parseInt(str, base);
      if (!Number.isSafeInteger(val)) {
        if (ctx.bi)
          break int;
        TomlError.x("integer value cannot be represented losslessly", ctx, startPtr);
      }
      return val;
    }
  return base === 10 ? BigInt(str) : BigInt((base === 2 ? "0b" : base === 8 ? "0o" : "0x") + str);
}
function parseDate(ctx, c, endChr) {
  let startPtr = ctx.p++, unsafeSeparator;
  if (!isDigit2(c) || !isDigit2(ctx.s.charCodeAt(ctx.p++)) || !isDigit2(ctx.s.charCodeAt(ctx.p++)) || !isDigit2(ctx.s.charCodeAt(ctx.p++))) {
    return parseNumber(ctx, ctx.p = startPtr, c, 0, endChr);
  }
  ctx.p += 5;
  if (!isDigit2(ctx.s.charCodeAt(ctx.p++)))
    TomlError.x("invalid date-time: date part is malformed", ctx, startPtr);
  if (ctx.p >= ctx.s.length || ((c = ctx.s.charCodeAt(ctx.p)) !== 32 || (unsafeSeparator = true, !isDigit2(ctx.s.charCodeAt(ctx.p + 1)))) && c !== 84 && c !== 116) {
    let t2 = ctx.s.slice(startPtr, ctx.p);
    return readDate(ctx, t2, 3, false, startPtr);
  }
  if (ctx.s.charCodeAt(ctx.p += 3) !== 58)
    TomlError.x("invalid date-time: time part is malformed", ctx, startPtr);
  if (ctx.s.charCodeAt(ctx.p += 3) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit2(ctx.s.charCodeAt(++ctx.p)))
      ;
  if (c = ctx.s.charCodeAt(ctx.p)) {
    if (c === 90 || c === 122) {
      let t2 = ctx.s.slice(startPtr, ++ctx.p);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, "[+00:00]");
    }
    if (c === 43 || c === 45) {
      let t2 = ctx.s.slice(startPtr, ctx.p += 6);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, !ctx.ld && "[" + ctx.s.slice(ctx.p - 6, ctx.p) + "]");
    }
  }
  let t = ctx.s.slice(startPtr, ctx.p);
  return readDate(ctx, t, 2, unsafeSeparator, startPtr);
}
function parseTime(ctx, c, endChr) {
  let start = ctx.p;
  if (!isDigit2(c) || !isDigit2(ctx.s.charCodeAt(++ctx.p))) {
    return parseNumber(ctx, --ctx.p, c, 0, endChr);
  }
  if (ctx.s.charCodeAt(ctx.p += 4) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit2(ctx.s.charCodeAt(++ctx.p)))
      ;
  let t = ctx.s.slice(start, ctx.p);
  return readDate(ctx, t, 4, false, start);
}
function readDate(ctx, str, type, unsafeDelim, errPtr, temporalSuffix) {
  if (ctx.ld) {
    let date = new TomlDate(str, type, unsafeDelim);
    if (!date.isValid())
      TomlError.x("invalid date", ctx, errPtr);
    return date;
  }
  try {
    if (temporalSuffix)
      str += temporalSuffix;
    switch (type) {
      case 1:
        return Temporal.ZonedDateTime.from(str);
      case 2:
        return Temporal.PlainDateTime.from(str);
      case 3:
        return Temporal.PlainDate.from(str);
      case 4:
        return Temporal.PlainTime.from(str);
    }
  } catch (e) {
    TomlError.x(e instanceof Error ? e.message : "" + e, ctx, errPtr);
  }
}

// node_modules/smol-toml/dist/util.js
function skipComment(ctx) {
  for (; ctx.p < ctx.s.length; ctx.p++) {
    let c = ctx.s.charCodeAt(ctx.p);
    if (c === 10)
      break;
    if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10) {
      ctx.p++;
      break;
    }
    if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in comments", ctx);
    }
  }
}
function skipVoid(ctx, banNewLines, banComments) {
  let c;
  while (ctx.p < ctx.s.length) {
    while (ctx.p < ctx.s.length && ((c = ctx.s.charCodeAt(ctx.p)) === 32 || c === 9 || !banNewLines && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)))
      ctx.p++;
    if (banComments || c !== 35)
      break;
    skipComment(ctx);
  }
}

// node_modules/smol-toml/dist/struct.js
function parseKey(ctx, end = 61) {
  let startPtr;
  let state = 0;
  let parsed = [];
  let sliceStart;
  let c = ctx.s.charCodeAt(startPtr = ctx.p);
  do {
    if (c === end) {
      if (!state)
        TomlError.x("unexpected end of key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      return ctx.p++, parsed;
    } else if (c === 46) {
      if (!state)
        TomlError.x("illegal empty bare key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      state = 0;
    } else if (!state && (c === 34 || c === 39)) {
      if (c === ctx.s.charCodeAt(ctx.p + 1) && c === ctx.s.charCodeAt(ctx.p + 2))
        TomlError.x("illegal quoted key: multiline strings are not allowed", ctx);
      parsed.push(parseString(ctx));
      state = 2;
      ctx.p--;
    } else if (c === 32 || c === 9) {
      if (state === 1) {
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
        state = 2;
      }
    } else if (state === 2 || c < 48 && c !== 45 || c > 57 && c < 65 || c > 90 && c < 97 && c !== 95 || c > 122) {
      TomlError.x("illegal character in key", ctx);
    } else if (!state) {
      state = 1;
      sliceStart = ctx.p;
    }
  } while (c = ctx.s.charCodeAt(++ctx.p));
  TomlError.x("incomplete key-value: cannot find end of key", ctx, startPtr);
}
function parseInlineTable(ctx) {
  let startPtr = ctx.p++;
  let res = /* @__PURE__ */ Object.create(null);
  let seen = /* @__PURE__ */ new Set();
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 125) {
      ctx.p++;
      return res;
    }
    let k;
    let t = res;
    let hasOwn = false;
    let errPtr = ctx.p;
    let key = parseKey(ctx);
    for (let i = 0; i < key.length; i++) {
      if (i)
        t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      k = key[i];
      if ((hasOwn = Object.hasOwn(t, k)) && (typeof t[k] !== "object" || seen.has(t[k]))) {
        TomlError.x("trying to redefine an already defined value", ctx, errPtr);
      }
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor")) {
        t = ctx.uk !== 1 && TomlError.x("document contains an unsafe property", ctx, errPtr);
        break;
      }
      if (!hasOwn && unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
      }
    }
    if (hasOwn) {
      TomlError.x("trying to redefine an already defined value", ctx, errPtr);
    }
    skipVoid(ctx, true, true);
    let value = extractValue(
      ctx,
      125
      /* } */
    );
    if (t && typeof (t[k] = value) === "object")
      seen.add(value);
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 125) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished table", ctx, startPtr);
}
function parseArray(ctx) {
  let startPtr = ctx.p++;
  let res = [];
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 93) {
      ctx.p++;
      return res;
    }
    res.push(extractValue(
      ctx,
      93
      /* ] */
    ));
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 93) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished array", ctx, startPtr);
}

// node_modules/smol-toml/dist/parse.js
function peekTable(ctx, key, table, meta, type) {
  let t = table;
  let m = meta;
  let k;
  let hasOwn = false;
  let state;
  for (let i = 0; i < key.length; i++) {
    if (i) {
      t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      m = (state = m[k]).c;
      if (type === 0 && (state.t === 1 || state.t === 2)) {
        return null;
      }
      if (state.t === 2) {
        let l = t.length - 1;
        t = t[l];
        m = m[l].c;
      }
    }
    k = key[i];
    if ((hasOwn = Object.hasOwn(t, k)) && m[k]?.t === 0 && m[k]?.d) {
      return null;
    }
    if (!hasOwn) {
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor"))
        return false;
      if (unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
        Object.defineProperty(m, k, { enumerable: true, configurable: true, writable: true });
      }
      m[k] = {
        t: i < key.length - 1 && type === 2 ? 3 : type,
        d: false,
        i: 0,
        c: /* @__PURE__ */ Object.create(null)
      };
    }
  }
  state = m[k];
  if (state.t !== type && !(type === 1 && state.t === 3)) {
    return null;
  }
  if (type === 2) {
    if (!state.d) {
      state.d = true;
      t[k] = [];
    }
    t[k].push(t = /* @__PURE__ */ Object.create(null));
    state.c[state.i++] = state = { t: 1, d: false, i: 0, c: /* @__PURE__ */ Object.create(null) };
  }
  if (state.d) {
    return null;
  }
  state.d = true;
  if (type === 1) {
    t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
  } else if (type === 0 && hasOwn) {
    return null;
  }
  return [k, t, state.c];
}
function validateTablePeek(ctx, peek, ptr) {
  if (peek === null || ctx.uk === 2)
    TomlError.x(peek === null ? "trying to redefine an already defined table or value" : "document contains an unsafe property", ctx, ptr);
}
function parse3(toml, options = {}) {
  let ctx = {
    s: toml,
    p: 0,
    d: options.maxDepth ?? 1e3,
    bi: options.integersAsBigInt ?? false,
    ld: options.useLegacyDate ?? true,
    uk: options.unsafeKeyBehaviour === "throw" ? 2 : options.unsafeKeyBehaviour === "drop" ? 1 : 0
  };
  let res = /* @__PURE__ */ Object.create(null);
  let meta = /* @__PURE__ */ Object.create(null);
  let tmp;
  let skipping = false;
  let tbl = res;
  let m = meta;
  if (toml.charCodeAt(0) === 65279)
    ctx.p++;
  skipVoid(ctx);
  while (ctx.p < toml.length) {
    if (toml.charCodeAt(ctx.p) === 91) {
      let isTableArray = toml.charCodeAt(++ctx.p) === 91;
      tmp = ctx.p += +isTableArray;
      skipping = false;
      let k = parseKey(
        ctx,
        93
        /* ] */
      );
      if (isTableArray) {
        if (toml.charCodeAt(ctx.p) !== 93) {
          TomlError.x("expected end of table array declaration", ctx);
        }
        ctx.p++;
      }
      let p = peekTable(
        ctx,
        k,
        res,
        meta,
        isTableArray ? 2 : 1
        /* Type.EXPLICIT */
      );
      if (!p) {
        validateTablePeek(ctx, p, tmp);
        skipping = true;
      } else {
        m = p[2];
        tbl = p[1];
      }
    } else {
      tmp = ctx.p;
      let k = parseKey(ctx);
      let p = peekTable(
        ctx,
        k,
        tbl,
        m,
        0
        /* Type.DOTTED */
      );
      if (!p && !skipping)
        validateTablePeek(ctx, p, tmp);
      skipVoid(ctx, true, true);
      let v = extractValue(ctx, void 0);
      if (p && !skipping)
        p[1][p[0]] = v;
    }
    skipVoid(ctx, true);
    if (ctx.p < toml.length && (tmp = toml.charCodeAt(ctx.p)) !== 10 && (tmp !== 13 || toml.charCodeAt(ctx.p + 1) !== 10)) {
      TomlError.x("each key-value declaration must be followed by an end-of-line", ctx);
    }
    skipVoid(ctx);
  }
  return res;
}

// node_modules/smol-toml/dist/stringify.js
var HAS_WELLFORMED = !!"".isWellFormed;

// src/interception.ts
var object = (v) => v && typeof v === "object" && !Array.isArray(v);
function off(v) {
  if (!object(v) || ["disabled", "enabled"].some(
    (k) => v[k] !== void 0 && typeof v[k] !== "boolean"
  ))
    throw Error();
  return v.disabled === true || v.enabled === false;
}
function hookCommand(cmd, id) {
  const match = cmd.trim().match(
    /^(?:exec\s+)?(?:env\s+)?(?:\w+=\S+\s+)*(?:"([^"]+)"|'([^']+)'|([^\s'"]+))\s+(.+)$/
  );
  if (!match) return;
  const token = match[1] || match[2] || match[3];
  const name = token.split("/").pop();
  if (name === "perl") {
    const observer = match[4].match(
      /^["']?[^"']*\/RTK Manager\/observe-[a-f0-9]+\.pl["']?\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+(claude|codex)\s+[a-f0-9]{32}$/
    );
    if (observer && observer[4] === id) {
      const binary = observer[1] || observer[2] || observer[3];
      if (/(?:^|\/)rtk$/.test(binary))
        return { backend: "RTK", token: binary, observer: true };
    }
  }
  const args = match[4].trim().split(/\s+/);
  if (name === "rtk" && args[0] === "hook" && args[1] === id)
    return { backend: "RTK", token };
  const suffix = id === "codex" ? "-codex" : "";
  if (name === "ecotokens" && ["hook" + suffix, "hook-post" + suffix].includes(args[0]))
    return { backend: "EcoTokens", token };
}
function checkHooks(env, id, raw) {
  const path = id === "claude" ? join2(env.claudeDir, "settings.json") : join2(env.codexDir, "hooks.json");
  let source = displayPath(env, path);
  const entries = [];
  try {
    if (raw === void 0) {
      const file = readSafe(path);
      if (file.problem) throw Error();
      raw = file.exists ? file.raw : "{}";
    }
    const parsed = parseJsonc(raw);
    if (!parsed.ok || !object(parsed.value)) throw Error();
    const doc = parsed.value;
    if (doc.disableAllHooks !== void 0 && typeof doc.disableAllHooks !== "boolean")
      throw Error();
    if (doc.disableAllHooks || doc.hooks !== void 0 && off(doc.hooks))
      return { entries, disabled: true };
    let states = {};
    if (id === "codex") {
      const cfg = readSafe(join2(env.codexDir, "config.toml"));
      source = displayPath(env, cfg.path);
      if (cfg.problem) throw Error();
      const config = parse3(cfg.raw);
      if (config.features?.hooks === false || config.features?.codex_hooks === false)
        return { entries, disabled: true };
      states = config.hooks?.state ?? {};
      if (!object(states)) throw Error();
      source = displayPath(env, path);
    }
    for (const event of ["PreToolUse", "PostToolUse"]) {
      const groups = doc.hooks?.[event];
      if (groups === void 0) continue;
      source = displayPath(env, path) + " \xB7 " + event;
      if (!Array.isArray(groups)) throw Error();
      for (const [gi, g] of groups.entries()) {
        if (off(g)) continue;
        if (!Array.isArray(g.hooks) || g.matcher !== void 0 && typeof g.matcher !== "string")
          throw Error();
        for (const [hi, h] of g.hooks.entries()) {
          const key = path + ":" + event.toLowerCase().replace("tooluse", "_tool_use") + ":" + gi + ":" + hi;
          if (off(h) || Object.hasOwn(states, key) && off(states[key]))
            continue;
          if (h.type !== void 0 && h.type !== "command") continue;
          if (typeof h.command !== "string" || !h.command.trim()) throw Error();
          const command = hookCommand(h.command, id);
          if (command)
            entries.push({
              ...command,
              event,
              matcher: g.matcher,
              source: source + "[" + gi + "].hooks[" + hi + "]"
            });
        }
      }
    }
    return { entries };
  } catch {
    return { entries, problem: source };
  }
}
function pluginBackend(name) {
  const leaf = name.split("/").pop().replace(/@.*$/, "").replace(/\.(ts|js)$/i, "");
  if (/^(?:opencode[-_])?rtk(?:[-_]opencode)?(?:[-_]plugin)?$/i.test(leaf))
    return "RTK";
  if (/^(?:opencode[-_])?ecotokens(?:[-_]opencode)?(?:[-_]plugin)?$/i.test(leaf))
    return "EcoTokens";
}
function checkPlugins(env) {
  const entries = [];
  const plugins = [];
  const hashes = [];
  let path = join2(env.opencodeDir, "opencode.json"), configPathExists = false;
  let source = "";
  const add = (name) => {
    plugins.push(name);
    const backend = pluginBackend(name);
    if (backend)
      entries.push({ backend, event: "plugin", token: name, source });
  };
  let problem;
  try {
    for (const file of ["opencode.json", "opencode.jsonc"]) {
      const candidate = join2(env.opencodeDir, file);
      source = displayPath(env, candidate);
      const read = readSafe(candidate);
      if (read.problem) throw Error();
      if (!read.exists) continue;
      if (!configPathExists) path = candidate;
      configPathExists = true;
      hashes.push(sha256(read.raw));
      const parsed = parseJsonc(read.raw);
      if (!parsed.ok || !object(parsed.value)) throw Error();
      for (const key of ["plugin", "plugins"]) {
        const list = parsed.value[key];
        if (list === void 0) continue;
        if (!Array.isArray(list)) throw Error();
        for (const [i, item] of list.entries()) {
          source = displayPath(env, candidate) + " \xB7 " + key + "[" + i + "]";
          if (Array.isArray(item) && (item[1] === false || item[1] !== void 0 && off(item[1])))
            continue;
          if (object(item) && off(item)) continue;
          const name = Array.isArray(item) ? item[0] : object(item) ? item.name : item;
          if (typeof name !== "string" || !name.trim()) throw Error();
          add(name);
        }
      }
    }
    for (const folder of ["plugins", "plugin"]) {
      const dir = join2(env.opencodeDir, folder);
      source = displayPath(env, dir);
      let names;
      try {
        names = readdirSync(dir).sort();
      } catch (e) {
        if (e.code === "ENOENT") continue;
        throw e;
      }
      for (const name of names) {
        if (!/\.(ts|js)$/.test(name) || !pluginBackend(name)) continue;
        const file = join2(dir, name);
        source = displayPath(env, file);
        const read = readSafe(file);
        if (read.problem || !read.raw.trim()) throw Error();
        hashes.push(name, sha256(read.raw));
        const before = entries.length;
        add(name);
        if (entries.length > before && read.raw.includes("ecotokens-v2-shim"))
          entries[entries.length - 1].shim = true;
      }
    }
  } catch {
    problem = source;
  }
  return {
    entries,
    problem,
    plugins,
    path,
    configPathExists,
    hash: sha256(JSON.stringify([hashes, problem]))
  };
}
function interception(id, check, checkedAt) {
  const expected = id === "opencode" ? "EcoTokens" : "RTK";
  const other = expected === "RTK" ? "EcoTokens" : "RTK";
  const active = new Set(check.entries.map((e) => e.backend));
  const conflict = active.size > 1;
  const unexpected = active.has(other);
  const evidence = check.entries.map(
    (e) => e.backend + (e.observer ? " (RTK Manager)" : "") + (e.shim ? " (V2 shim)" : "") + " \xB7 " + e.source
  ).join(" / ");
  const base = { key: "interception", checkedAt };
  if (check.problem)
    return {
      ...base,
      state: "unknown",
      title: { zh: "\u91CD\u590D\u63A5\u7BA1\u68C0\u67E5", en: "Duplicate interception check" },
      evidence: {
        zh: "\u65E0\u6CD5\u8BFB\u53D6\u6216\u89E3\u6790 " + check.problem,
        en: "Cannot read or parse " + check.problem
      },
      next: {
        zh: "\u6838\u5BF9\u6743\u9650\u548C\u683C\u5F0F\uFF0C\u5237\u65B0\u540E\u518D\u4FEE\u590D\u3002",
        en: "Check permissions and format, then refresh before repairing."
      }
    };
  return {
    ...base,
    state: conflict ? "failed" : unexpected ? "missing" : active.size ? "configured" : "missing",
    title: conflict ? {
      zh: "\u91CD\u590D\u63A5\u7BA1\u8B66\u544A \xB7 RTK \u4E0E EcoTokens \u540C\u65F6\u914D\u7F6E",
      en: "Duplicate interception \xB7 RTK and EcoTokens configured"
    } : { zh: "\u538B\u7F29\u63A5\u7BA1\u914D\u7F6E", en: "Compression configuration" },
    evidence: evidence ? { zh: evidence, en: evidence } : {
      zh: "\u672A\u53D1\u73B0\u542F\u7528\u7684\u538B\u7F29 Hook \u6216\u63D2\u4EF6\u3002",
      en: "No enabled compression hook or plugin found."
    },
    next: unexpected ? {
      zh: "\u8BF7\u624B\u52A8\u505C\u7528\u6B64\u667A\u80FD\u4F53\u7684 " + other + " \u63A5\u7BA1\uFF0C\u4EC5\u4FDD\u7559 " + expected + "\uFF0C\u91CD\u542F\u667A\u80FD\u4F53\u540E\u5237\u65B0\u3002",
      en: "Manually disable " + other + " for this agent. Keep only " + expected + ", restart the agent and refresh."
    } : !active.size && id === "opencode" ? {
      zh: "\u786E\u8BA4\u6CA1\u6709 RTK \u63D2\u4EF6\u540E\uFF0C\u53EF\u624B\u52A8\u8FD0\u884C ecotokens install --target opencode \u5E76\u91CD\u542F OpenCode\u3002",
      en: "After confirming RTK is absent, run ecotokens install --target opencode manually and restart OpenCode."
    } : void 0
  };
}

// src/detect.ts
import * as fs3 from "node:fs";
import { join as join4, dirname as dirname2 } from "node:path";

// src/repair.ts
import * as fs2 from "node:fs";
import { randomUUID } from "node:crypto";
import { join as join3 } from "node:path";
var PlanError = class extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
  code;
  detail;
};
function backupKey(id, target, event) {
  if (id === "claude" && target === "hook") return `claude.hook.${event ?? "pre"}`;
  if (id === "claude" && target === "baseUrl") return "claude.baseUrl";
  return "codex.hook.pre";
}
function backupLabel(id, target, event) {
  if (id === "claude" && target === "hook")
    return event === "post" ? { zh: "Claude \xB7 PostToolUse Hook \u5907\u4EFD", en: "Claude \xB7 PostToolUse hook backup" } : { zh: "Claude \xB7 PreToolUse Hook \u5907\u4EFD", en: "Claude \xB7 PreToolUse hook backup" };
  if (id === "claude") return { zh: "Claude \xB7 Base URL \u5907\u4EFD", en: "Claude \xB7 Base URL backup" };
  return { zh: "Codex \xB7 PreToolUse Hook \u5907\u4EFD", en: "Codex \xB7 PreToolUse hook backup" };
}
function hashState(file) {
  return file.exists ? sha256(file.raw) : "absent";
}
function guardDetail() {
  return {
    zh: "\u6587\u4EF6\u5728\u9884\u89C8\u540E\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u751F\u6210\u9884\u89C8\u3002",
    en: "The file changed after the preview was generated; generate a new preview."
  };
}
function expiredDetail() {
  return {
    zh: "\u9884\u89C8\u5DF2\u8D85\u8FC7\u4E24\u5206\u949F\u6709\u6548\u671F\uFF0C\u8BF7\u91CD\u65B0\u751F\u6210\u3002",
    en: "The preview is older than two minutes; generate a new one."
  };
}
async function restoreFile(path, file) {
  if (file.exists) writeAtomic(path, file.raw);
  else {
    try {
      fs2.unlinkSync(path);
    } catch {
    }
  }
}
async function buildPlan(spec, ctx) {
  const { env } = ctx;
  if (spec.id !== "claude" && spec.id !== "codex")
    throw new PlanError("unsupported", {
      zh: "\u8BE5\u667A\u80FD\u4F53\u4E0D\u652F\u6301\u81EA\u52A8\u4FEE\u590D\u5199\u5165\u3002",
      en: "This agent has no automated repair."
    });
  if (spec.target === "baseUrl" && spec.id !== "claude")
    throw new PlanError("unsupported", {
      zh: "\u4EC5 Claude Code \u652F\u6301 Base URL \u4FEE\u590D\u3002",
      en: "Only Claude Code has a Base URL repair."
    });
  if (spec.target === "hook") {
    if (spec.id === "claude") return planHook(spec, spec.event ?? "pre", ctx);
    return planHook(spec, "pre", ctx);
  }
  if (spec.mode === "apply") return planBaseUrlApply(spec, ctx);
  return planBaseUrlRestore(spec, ctx);
}
async function planHook(spec, event, ctx) {
  const { env } = ctx;
  const id = spec.id;
  const key = backupKey(id, "hook", id === "claude" ? event : void 0);
  const path = id === "claude" ? join3(env.claudeDir, "settings.json") : join3(env.codexDir, "hooks.json");
  const eventName = id === "claude" ? event === "post" ? "PostToolUse" : "PreToolUse" : "PreToolUse";
  function guardHook(raw2, restoring = false) {
    const check = checkHooks(env, id, raw2);
    if (check.problem || !restoring && check.disabled)
      throw new PlanError("unsafe", {
        zh: "\u65E0\u6CD5\u786E\u8BA4 Hook \u542F\u7528\u72B6\u6001\uFF0C\u5DF2\u6682\u505C\u5199\u5165\u3002\u8BF7\u6838\u5BF9 " + (check.problem ?? path),
        en: "Hook status unavailable or disabled. Check " + (check.problem ?? path)
      });
    if (!restoring && check.entries.some((e) => e.observer && e.event === eventName))
      throw new PlanError("unsafe", {
        zh: "RTK Manager \u5DF2\u5728\u6B64\u4E8B\u4EF6\u8C03\u7528 RTK\uFF0C\u8BF7\u624B\u52A8\u6838\u5BF9\u89C2\u5BDF\u811A\u672C\u3002",
        en: "RTK Manager already invokes RTK for this event. Review the observer manually."
      });
    if (check.entries.some((e) => e.backend === "EcoTokens") && (!restoring || check.entries.some((e) => e.backend === "RTK")))
      throw new PlanError("unsafe", {
        zh: "\u6B64\u667A\u80FD\u4F53\u5DF2\u542F\u7528 EcoTokens\u3002\u8BF7\u624B\u52A8\u6838\u5BF9\u63A5\u7BA1\u914D\u7F6E\uFF0C\u5DF2\u963B\u6B62\u91CD\u590D\u63A5\u7BA1\u3002",
        en: "EcoTokens is enabled for this agent. Review its hooks before enabling RTK."
      });
  }
  const hookLabel = id === "claude" ? event === "post" ? { zh: "Claude \xB7 PostToolUse Hook", en: "Claude \xB7 PostToolUse hook" } : { zh: "Claude \xB7 PreToolUse Hook", en: "Claude \xB7 PreToolUse hook" } : { zh: "Codex \xB7 PreToolUse Hook", en: "Codex \xB7 PreToolUse hook" };
  if (spec.mode === "restore") {
    const record2 = ctx.backups[key];
    if (!record2 || record2.kind !== "hooks" || record2.path !== path || record2.eventName !== eventName)
      throw new PlanError("notfound", {
        zh: "\u6CA1\u6709\u53EF\u7528\u7684 Hook \u5907\u4EFD\u3002",
        en: "No hook backup is available."
      });
    const cur = readSafe(path);
    if (cur.problem)
      throw new PlanError("unsafe", {
        zh: `\u65E0\u6CD5\u5B89\u5168\u8BFB\u53D6 ${displayPath(env, path)}\uFF1A${cur.detail ?? cur.problem}`,
        en: `Cannot safely read ${displayPath(env, path)}: ${cur.detail ?? cur.problem}`
      });
    if (!cur.exists || hashState(cur) !== record2.afterHash)
      throw new PlanError("stale", {
        zh: "\u5F53\u524D\u6587\u4EF6\u4E0E\u4E0A\u6B21\u5199\u5165\u7ED3\u679C\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u62D2\u7EDD\u56DE\u6EDA\uFF1B\u8BF7\u624B\u52A8\u6838\u5BF9\u3002",
        en: "The current file does not match the last write; rollback refused. Review it manually."
      });
    const parsed2 = parseJsonc(cur.raw);
    if (!parsed2.ok || !parsed2.value || typeof parsed2.value !== "object" || Array.isArray(parsed2.value))
      throw new PlanError("format", {
        zh: `${displayPath(env, path)} \u89E3\u6790\u5931\u8D25\uFF1A${parsed2.ok ? "\u6839\u8282\u70B9\u4E0D\u662F\u5BF9\u8C61" : parsed2.error}`,
        en: `Failed to parse ${displayPath(env, path)}: ${parsed2.ok ? "root is not an object" : parsed2.error}`
      });
    let resRaw = cur.raw;
    if (!record2.hadFile) {
    } else if (record2.hadSection) {
      resRaw = editJson(resRaw, ["hooks", eventName], record2.beforeSection);
    } else {
      resRaw = editJson(resRaw, ["hooks", eventName], void 0);
      const after = parseJsonc(resRaw);
      if (after.ok) {
        const h = after.value?.hooks;
        if (h && typeof h === "object" && !Array.isArray(h) && Object.keys(h).length === 0)
          resRaw = editJson(resRaw, ["hooks"], void 0);
      }
    }
    if (record2.hadFile) {
      const check = parseJsonc(resRaw);
      if (!check.ok)
        throw new PlanError("integrity", {
          zh: "\u65E0\u6CD5\u6784\u9020\u5907\u4EFD\u5BF9\u5E94\u7684\u914D\u7F6E\u5185\u5BB9\uFF0C\u5DF2\u53D6\u6D88\u56DE\u6EDA\u3002",
          en: "Could not construct the backed-up content; rollback cancelled."
        });
    }
    if (record2.hadFile) guardHook(resRaw, true);
    const token2 = randomUUID();
    const expiresAt2 = Date.now() + 12e4;
    const preview2 = {
      token: token2,
      title: { zh: `\u6062\u590D ${hookLabel.zh} \u4E0A\u6B21\u5907\u4EFD`, en: `Restore last backup of ${hookLabel.en}` },
      files: [displayPath(env, path)],
      changes: [
        {
          target: { zh: `hooks.${eventName}`, en: `hooks.${eventName}` },
          before: {
            zh: `\u5F53\u524D\u6587\u4EF6\uFF08\u672C\u6B21\u5199\u5165\u7684 ${hookLabel.zh} \u6761\u76EE\uFF09`,
            en: `Current file (the ${hookLabel.en} entry written by TokenPilot)`
          },
          after: record2.hadFile ? record2.hadSection ? {
            zh: `\u6062\u590D\u4E3A\u5907\u4EFD\u4E2D\u7684 hooks.${eventName} \u5185\u5BB9`,
            en: `Restore the backed-up hooks.${eventName} content`
          } : {
            zh: `\u79FB\u9664\u672C\u6B21\u6CE8\u518C\u7684 hooks.${eventName} \u6761\u76EE`,
            en: `Remove the hooks.${eventName} entry added by TokenPilot`
          } : {
            zh: "\u5220\u9664\u672C\u6B21\u65B0\u5EFA\u7684\u914D\u7F6E\u6587\u4EF6",
            en: "Delete the config file created by TokenPilot"
          }
        }
      ],
      notes: [
        {
          zh: "\u4EC5\u5728\u5F53\u524D\u6587\u4EF6\u4ECD\u7B49\u4E8E\u4E0A\u6B21\u5199\u5165\u7ED3\u679C\u65F6\u6267\u884C\u56DE\u6EDA\uFF1B\u4EC5\u5F71\u54CD\u4E0A\u8FF0\u4E8B\u4EF6\u6BB5\u3002",
          en: "Rolls back only when the current file still matches the last write; only the event section above is affected."
        },
        {
          zh: "\u786E\u8BA4\u540E\u539F\u5B50\u5199\u5165\u5E76\u81EA\u52A8\u590D\u68C0\uFF1B\u4E24\u5206\u949F\u5185\u6709\u6548\u3002",
          en: "Confirmed writes are atomic and re-checked automatically; valid for two minutes."
        }
      ],
      expiresAt: expiresAt2
    };
    return {
      preview: preview2,
      spec,
      expiresAt: expiresAt2,
      async commit() {
        if (Date.now() > expiresAt2) throw new PlanError("expired", expiredDetail());
        const now = readSafe(path);
        if (now.problem) throw new PlanError("unsafe", void 0);
        if (!now.exists || now.raw !== cur.raw) throw new PlanError("stale", guardDetail());
        if (hashState(now) !== record2.afterHash)
          throw new PlanError("stale", {
            zh: "\u5F53\u524D\u6587\u4EF6\u4E0E\u4E0A\u6B21\u5199\u5165\u7ED3\u679C\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u62D2\u7EDD\u56DE\u6EDA\u3002",
            en: "The file no longer matches the last write; rollback refused."
          });
        try {
          if (record2.hadFile) {
            guardHook(resRaw, true);
            writeAtomic(path, resRaw);
            const back = readSafe(path);
            if (!back.exists || back.raw !== resRaw) {
              await restoreFile(path, cur);
              throw new PlanError("integrity", {
                zh: "\u56DE\u6EDA\u5199\u5165\u540E\u590D\u68C0\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u5C1D\u8BD5\u6062\u590D\u56DE\u6EDA\u524D\u5185\u5BB9\u3002",
                en: "Post-write check failed after rollback; restored the pre-rollback content."
              });
            }
            const p = parseJsonc(back.raw);
            if (!p.ok) {
              await restoreFile(path, cur);
              throw new PlanError("integrity", {
                zh: "\u56DE\u6EDA\u540E\u7684\u914D\u7F6E\u65E0\u6CD5\u89E3\u6790\uFF0C\u5DF2\u5C1D\u8BD5\u6062\u590D\u56DE\u6EDA\u524D\u5185\u5BB9\u3002",
                en: "Rolled-back config failed to parse; restored the pre-rollback content."
              });
            }
          } else {
            await restoreFile(path, { exists: false, raw: "" });
          }
        } catch (e) {
          if (e instanceof PlanError) throw e;
          throw new PlanError("write", {
            zh: `\u5199\u5165\u5931\u8D25\uFF1A${displayPath(env, path)}`,
            en: `Write failed: ${displayPath(env, path)}`
          });
        }
        return { removeKey: key };
      }
    };
  }
  if (!ctx.rtkPath)
    throw new PlanError("missing", {
      zh: "\u672A\u627E\u5230 rtk \u53EF\u6267\u884C\u6587\u4EF6\uFF0C\u65E0\u6CD5\u5199\u5165 Hook \u547D\u4EE4\u3002",
      en: "rtk executable not found; cannot write a hook command."
    });
  const file = readSafe(path);
  if (file.problem)
    throw new PlanError("unsafe", {
      zh: `\u65E0\u6CD5\u5B89\u5168\u8BFB\u53D6 ${displayPath(env, path)}\uFF1A${file.detail ?? file.problem}`,
      en: `Cannot safely read ${displayPath(env, path)}: ${file.detail ?? file.problem}`
    });
  const raw = file.exists ? file.raw : "{}";
  const parsed = parseJsonc(raw);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value))
    throw new PlanError("format", {
      zh: `${displayPath(env, path)} ${file.exists ? "\u89E3\u6790\u5931\u8D25" : "\u65E0\u6CD5\u521D\u59CB\u5316"}\uFF1A${parsed.ok ? "\u6839\u8282\u70B9\u4E0D\u662F\u5BF9\u8C61" : parsed.error}`,
      en: `${displayPath(env, path)} ${file.exists ? "failed to parse" : "could not be initialized"}: ${parsed.ok ? "root is not an object" : parsed.error}`
    });
  const doc = parsed.value;
  if (doc.hooks !== void 0 && (typeof doc.hooks !== "object" || doc.hooks === null || Array.isArray(doc.hooks)))
    throw new PlanError("format", {
      zh: "\u914D\u7F6E\u4E2D\u7684 hooks \u5B57\u6BB5\u4E0D\u662F\u5BF9\u8C61\uFF0C\u672A\u4FEE\u6539\u3002",
      en: "The hooks field is not an object; nothing was changed."
    });
  const existing = doc.hooks?.[eventName];
  if (existing !== void 0 && !Array.isArray(existing))
    throw new PlanError("format", {
      zh: `hooks.${eventName} \u4E0D\u662F\u6570\u7EC4\uFF0C\u672A\u4FEE\u6539\u3002`,
      en: `hooks.${eventName} is not an array; nothing was changed.`
    });
  guardHook(raw);
  const groups = Array.isArray(existing) ? existing : [];
  const nextGroups = [];
  let removed = 0;
  for (const g of groups) {
    if (!g || typeof g !== "object" || Array.isArray(g)) {
      nextGroups.push(g);
      continue;
    }
    const hs = Array.isArray(g.hooks) ? g.hooks : [];
    const kept = hs.filter((h) => {
      const cmd = h?.command;
      const entry = typeof cmd === "string" && (h.type === void 0 || h.type === "command") ? hookCommand(cmd, id) : void 0;
      if (entry?.backend === "RTK" && !entry.observer && !g.disabled && g.enabled !== false && !h.disabled && h.enabled !== false) {
        removed++;
        return false;
      }
      return true;
    });
    if (kept.length !== hs.length) {
      if (kept.length > 0) nextGroups.push({ ...g, hooks: kept });
    } else nextGroups.push(g);
  }
  const command = shellQuote(ctx.rtkPath) + " hook " + id;
  const matcher = id === "claude" ? event === "post" ? "Bash|Read|Grep|Glob|WebFetch|WebSearch" : "Bash" : "Bash";
  nextGroups.push({ matcher, hooks: [{ type: "command", command }] });
  let nextRaw = raw;
  if (!doc.hooks || typeof doc.hooks !== "object") nextRaw = editJson(nextRaw, ["hooks"], {});
  nextRaw = editJson(nextRaw, ["hooks", eventName], nextGroups);
  if (file.exists && nextRaw === raw)
    throw new PlanError("same", {
      zh: "Hook \u5DF2\u662F\u89C4\u8303\u6CE8\u518C\uFF0C\u6CA1\u6709\u9700\u8981\u4FEE\u6539\u7684\u5185\u5BB9\u3002",
      en: "The hook is already registered canonically; nothing to change."
    });
  const afterParse = parseJsonc(nextRaw);
  if (!afterParse.ok)
    throw new PlanError("integrity", {
      zh: "\u751F\u6210\u7684\u914D\u7F6E\u65E0\u6CD5\u89E3\u6790\uFF0C\u5DF2\u53D6\u6D88\u5199\u5165\u3002",
      en: "The generated config failed to parse; write cancelled."
    });
  guardHook(nextRaw);
  const placed = afterParse.value?.hooks?.[eventName];
  if (!Array.isArray(placed))
    throw new PlanError("integrity", {
      zh: "\u590D\u68C0\u672A\u627E\u5230\u751F\u6210\u7684 Hook \u6BB5\uFF0C\u5DF2\u53D6\u6D88\u5199\u5165\u3002",
      en: "The generated hook section was not found on re-check; write cancelled."
    });
  const last = placed[placed.length - 1];
  if (!last?.hooks?.some((h) => h?.command === command))
    throw new PlanError("integrity", {
      zh: "\u590D\u68C0\u672A\u627E\u5230\u751F\u6210\u7684 Hook \u547D\u4EE4\uFF0C\u5DF2\u53D6\u6D88\u5199\u5165\u3002",
      en: "The generated hook command was not found on re-check; write cancelled."
    });
  const beforeHash = hashState(file);
  const afterHash = hashState({ exists: true, raw: nextRaw });
  const record = {
    kind: "hooks",
    key,
    path,
    at: Date.now(),
    label: backupLabel(id, "hook", id === "claude" ? event : void 0),
    beforeHash,
    afterHash,
    hadFile: file.exists,
    eventName,
    hadSection: !!doc.hooks && Object.hasOwn(doc.hooks, eventName),
    beforeSection: doc.hooks && Object.hasOwn(doc.hooks, eventName) ? JSON.parse(JSON.stringify(doc.hooks[eventName])) : null
  };
  const token = randomUUID();
  const expiresAt = Date.now() + 12e4;
  const notes = [
    {
      zh: "\u4EC5\u4FEE\u6539 hooks \u4E2D\u5BF9\u5E94\u7684\u4E8B\u4EF6\u6BB5\uFF0C\u4FDD\u7559\u5176\u4ED6 Hook \u4E0E\u5168\u90E8\u5176\u4ED6\u914D\u7F6E\uFF1B\u5907\u4EFD\u53EA\u4FDD\u5B58\u8BE5\u4E8B\u4EF6\u6BB5\uFF0C\u4E0D\u5305\u542B\u5BC6\u94A5\u3002",
      en: "Only the matching hooks event section changes; other hooks and all other settings are preserved; the backup stores only that event section, never secrets."
    },
    {
      zh: "\u786E\u8BA4\u540E\u539F\u5B50\u5199\u5165\u5E76\u81EA\u52A8\u590D\u68C0\uFF1B\u4E24\u5206\u949F\u5185\u6709\u6548\u3002",
      en: "Confirmed writes are atomic and re-checked automatically; valid for two minutes."
    }
  ];
  if (id === "claude")
    notes.unshift({
      zh: "Claude Code \u9700\u8981\u91CD\u542F\u540E\u91CD\u65B0\u52A0\u8F7D hooks\uFF1B\u63D2\u4EF6\u4E0D\u4F1A\u91CD\u542F\u6216\u5B89\u88C5\u4EFB\u4F55\u7A0B\u5E8F\u3002",
      en: "Claude Code must be restarted to reload hooks; the plugin never restarts or installs anything."
    });
  else
    notes.unshift({
      zh: "Codex \u9996\u6B21\u8FD0\u884C\u65B0 Hook \u65F6\u53EF\u80FD\u8981\u6C42\u4FE1\u4EFB\u786E\u8BA4\uFF1B\u63D2\u4EF6\u4E0D\u4F1A\u81EA\u52A8\u5199\u5165\u4FE1\u4EFB\u54C8\u5E0C\u3002",
      en: "Codex may ask to trust the new hook on first run; the plugin does not write trust hashes."
    });
  const preview = {
    token,
    title: {
      zh: `\u6CE8\u518C / \u4FEE\u590D ${hookLabel.zh}`,
      en: `Register / repair ${hookLabel.en}`
    },
    files: [file.exists ? displayPath(env, path) : displayPath(env, path) + "\uFF08\u65B0\u5EFA / create\uFF09"],
    changes: [
      {
        target: { zh: `hooks.${eventName}`, en: `hooks.${eventName}` },
        before: removed ? {
          zh: `\u73B0\u6709 RTK \u6761\u76EE ${removed} \u6761\uFF08\u5C06\u66FF\u6362\u4E3A\u89C4\u8303\u6761\u76EE\uFF09`,
          en: `${removed} existing RTK entry(ies) will be replaced by the canonical entry`
        } : {
          zh: `\u672A\u6CE8\u518C rtk hook ${id}`,
          en: `rtk hook ${id} is not registered`
        },
        after: {
          zh: `matcher=${matcher} \xB7 ${command}`,
          en: `matcher=${matcher} \xB7 ${command}`
        }
      }
    ],
    notes,
    expiresAt
  };
  return {
    preview,
    spec,
    expiresAt,
    async commit() {
      if (Date.now() > expiresAt) throw new PlanError("expired", expiredDetail());
      const now = readSafe(path);
      if (now.problem) throw new PlanError("unsafe", void 0);
      if (now.exists !== file.exists || now.raw !== file.raw) throw new PlanError("stale", guardDetail());
      guardHook(raw);
      guardHook(nextRaw);
      try {
        writeAtomic(path, nextRaw);
      } catch {
        throw new PlanError("write", {
          zh: `\u5199\u5165\u5931\u8D25\uFF1A${displayPath(env, path)}`,
          en: `Write failed: ${displayPath(env, path)}`
        });
      }
      const back = readSafe(path);
      if (!back.exists || back.raw !== nextRaw) {
        await restoreFile(path, file);
        throw new PlanError("integrity", {
          zh: "\u5199\u5165\u540E\u590D\u68C0\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u6062\u590D\u539F\u5185\u5BB9\u3002",
          en: "Post-write check differed; original content restored."
        });
      }
      const recheck = parseJsonc(back.raw);
      if (!recheck.ok) {
        await restoreFile(path, file);
        throw new PlanError("integrity", {
          zh: "\u5199\u5165\u540E\u914D\u7F6E\u65E0\u6CD5\u89E3\u6790\uFF0C\u5DF2\u6062\u590D\u539F\u5185\u5BB9\u3002",
          en: "Written config failed to parse; original content restored."
        });
      }
      record.at = Date.now();
      return { record };
    }
  };
}
async function planBaseUrlApply(spec, ctx) {
  const { env } = ctx;
  const path = join3(env.claudeDir, "settings.json");
  const key = "claude.baseUrl";
  const port = ctx.proxyPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new PlanError("unknown", {
      zh: "RTK Proxy \u7AEF\u53E3\u65E0\u6548\uFF0C\u65E0\u6CD5\u751F\u6210\u76EE\u6807\u5730\u5740\u3002",
      en: "The RTK Proxy port is invalid; cannot build the target URL."
    });
  const target = "http://127.0.0.1:" + port;
  const file = readSafe(path);
  if (file.problem)
    throw new PlanError("unsafe", {
      zh: `\u65E0\u6CD5\u5B89\u5168\u8BFB\u53D6 ${displayPath(env, path)}\uFF1A${file.detail ?? file.problem}`,
      en: `Cannot safely read ${displayPath(env, path)}: ${file.detail ?? file.problem}`
    });
  const raw = file.exists ? file.raw : "{}";
  const parsed = parseJsonc(raw);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value))
    throw new PlanError("format", {
      zh: `${displayPath(env, path)} ${file.exists ? "\u89E3\u6790\u5931\u8D25" : "\u65E0\u6CD5\u521D\u59CB\u5316"}\uFF1A${parsed.ok ? "\u6839\u8282\u70B9\u4E0D\u662F\u5BF9\u8C61" : parsed.error}`,
      en: `${displayPath(env, path)} ${file.exists ? "failed to parse" : "could not be initialized"}: ${parsed.ok ? "root is not an object" : parsed.error}`
    });
  const doc = parsed.value;
  if (doc.env !== void 0 && (typeof doc.env !== "object" || doc.env === null || Array.isArray(doc.env)))
    throw new PlanError("format", {
      zh: "\u914D\u7F6E\u4E2D\u7684 env \u5B57\u6BB5\u4E0D\u662F\u5BF9\u8C61\uFF0C\u672A\u4FEE\u6539\u3002",
      en: "The env field is not an object; nothing was changed."
    });
  const curVal = doc.env?.ANTHROPIC_BASE_URL;
  if (curVal !== void 0 && typeof curVal !== "string")
    throw new PlanError("format", {
      zh: "env.ANTHROPIC_BASE_URL \u4E0D\u662F\u5B57\u7B26\u4E32\uFF0C\u672A\u4FEE\u6539\u3002",
      en: "env.ANTHROPIC_BASE_URL is not a string; nothing was changed."
    });
  if (curVal === target)
    throw new PlanError("same", {
      zh: "Base URL \u5DF2\u6307\u5411\u8BE5\u5730\u5740\uFF0C\u65E0\u9700\u4FEE\u6539\u3002",
      en: "The Base URL already points there; nothing to change."
    });
  let nextRaw = raw;
  if (!doc.env || typeof doc.env !== "object") nextRaw = editJson(nextRaw, ["env"], {});
  nextRaw = editJson(nextRaw, ["env", "ANTHROPIC_BASE_URL"], target);
  const afterParse = parseJsonc(nextRaw);
  if (!afterParse.ok || afterParse.value?.env?.ANTHROPIC_BASE_URL !== target)
    throw new PlanError("integrity", {
      zh: "\u751F\u6210\u7684\u914D\u7F6E\u590D\u68C0\u5931\u8D25\uFF0C\u5DF2\u53D6\u6D88\u5199\u5165\u3002",
      en: "Re-check of the generated config failed; write cancelled."
    });
  const record = {
    kind: "baseUrl",
    key,
    path,
    at: Date.now(),
    label: backupLabel("claude", "baseUrl"),
    beforeHash: hashState(file),
    afterHash: hashState({ exists: true, raw: nextRaw }),
    hadFile: file.exists,
    hadEnv: !!doc.env && typeof doc.env === "object",
    hadKey: !!doc.env && typeof doc.env === "object" && Object.hasOwn(doc.env, "ANTHROPIC_BASE_URL"),
    previous: typeof curVal === "string" ? curVal : null
  };
  const token = randomUUID();
  const expiresAt = Date.now() + 12e4;
  const preview = {
    token,
    title: { zh: "\u5C06 Claude Base URL \u6307\u5411\u672C\u5730 RTK Proxy", en: "Point Claude Base URL to local RTK Proxy" },
    files: [file.exists ? displayPath(env, path) : displayPath(env, path) + "\uFF08\u65B0\u5EFA / create\uFF09"],
    changes: [
      {
        target: { zh: "env.ANTHROPIC_BASE_URL", en: "env.ANTHROPIC_BASE_URL" },
        before: {
          zh: `env.ANTHROPIC_BASE_URL = ${curVal ?? "\uFF08\u672A\u8BBE\u7F6E\uFF09"}`,
          en: `env.ANTHROPIC_BASE_URL = ${curVal ?? "(unset)"}`
        },
        after: {
          zh: `env.ANTHROPIC_BASE_URL = ${target}`,
          en: `env.ANTHROPIC_BASE_URL = ${target}`
        }
      }
    ],
    notes: [
      {
        zh: "\u4EC5\u4FEE\u6539 env.ANTHROPIC_BASE_URL \u4E00\u9879\uFF1B\u4E0D\u8BFB\u53D6\u3001\u4E0D\u5C55\u793A\u3001\u4E0D\u5907\u4EFD\u5176\u4ED6\u73AF\u5883\u53D8\u91CF\u6216\u5BC6\u94A5\u3002",
        en: "Only env.ANTHROPIC_BASE_URL changes; no other environment variable or secret is read, shown or backed up."
      },
      {
        zh: "\u5907\u4EFD\u53EA\u8BB0\u5F55\u8BE5\u9879\u539F\u503C\uFF0C\u56DE\u6EDA\u65F6\u4EC5\u5728\u6587\u4EF6\u4ECD\u7B49\u4E8E\u672C\u6B21\u5199\u5165\u7ED3\u679C\u65F6\u6267\u884C\u3002",
        en: "The backup stores only this key's previous value; rollback runs only while the file still matches this write."
      },
      {
        zh: "\u672C\u64CD\u4F5C\u4E0D\u4F1A\u542F\u52A8\u3001\u505C\u6B62\u6216\u914D\u7F6E\u4EE3\u7406\u4E0E CC Switch\uFF1B\u8BF7\u5148\u786E\u4FDD RTK Proxy \u5DF2\u5728\u7AEF\u53E3 " + port + " \u76D1\u542C\u3002",
        en: "This action never starts, stops or configures the proxy or CC Switch; make sure RTK Proxy listens on port " + port + " first."
      },
      {
        zh: "\u786E\u8BA4\u540E\u539F\u5B50\u5199\u5165\u5E76\u81EA\u52A8\u590D\u68C0\uFF1B\u4E24\u5206\u949F\u5185\u6709\u6548\u3002",
        en: "Confirmed writes are atomic and re-checked automatically; valid for two minutes."
      }
    ],
    expiresAt
  };
  return {
    preview,
    spec,
    expiresAt,
    async commit() {
      if (Date.now() > expiresAt) throw new PlanError("expired", expiredDetail());
      const now = readSafe(path);
      if (now.problem) throw new PlanError("unsafe", void 0);
      if (now.exists !== file.exists || now.raw !== file.raw) throw new PlanError("stale", guardDetail());
      try {
        writeAtomic(path, nextRaw);
      } catch {
        throw new PlanError("write", {
          zh: `\u5199\u5165\u5931\u8D25\uFF1A${displayPath(env, path)}`,
          en: `Write failed: ${displayPath(env, path)}`
        });
      }
      const back = readSafe(path);
      const p = back.exists ? parseJsonc(back.raw) : { ok: false };
      if (!back.exists || back.raw !== nextRaw || !p.ok) {
        await restoreFile(path, file);
        throw new PlanError("integrity", {
          zh: "\u5199\u5165\u540E\u590D\u68C0\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u6062\u590D\u539F\u5185\u5BB9\u3002",
          en: "Post-write check differed; original content restored."
        });
      }
      record.at = Date.now();
      return { record };
    }
  };
}
async function planBaseUrlRestore(spec, ctx) {
  const { env } = ctx;
  const path = join3(env.claudeDir, "settings.json");
  const key = "claude.baseUrl";
  const record = ctx.backups[key];
  if (!record || record.kind !== "baseUrl" || record.path !== path)
    throw new PlanError("notfound", {
      zh: "\u6CA1\u6709\u53EF\u7528\u7684 Base URL \u5907\u4EFD\u3002",
      en: "No Base URL backup is available."
    });
  const cur = readSafe(path);
  if (cur.problem)
    throw new PlanError("unsafe", {
      zh: `\u65E0\u6CD5\u5B89\u5168\u8BFB\u53D6 ${displayPath(env, path)}\uFF1A${cur.detail ?? cur.problem}`,
      en: `Cannot safely read ${displayPath(env, path)}: ${cur.detail ?? cur.problem}`
    });
  if (!cur.exists || hashState(cur) !== record.afterHash)
    throw new PlanError("stale", {
      zh: "\u5F53\u524D\u6587\u4EF6\u4E0E\u4E0A\u6B21\u5199\u5165\u7ED3\u679C\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u62D2\u7EDD\u56DE\u6EDA\uFF1B\u8BF7\u624B\u52A8\u6838\u5BF9\u3002",
      en: "The current file does not match the last write; rollback refused. Review it manually."
    });
  const parsed = parseJsonc(cur.raw);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value))
    throw new PlanError("format", {
      zh: `${displayPath(env, path)} \u89E3\u6790\u5931\u8D25\uFF0C\u5DF2\u53D6\u6D88\u56DE\u6EDA\u3002`,
      en: `Failed to parse ${displayPath(env, path)}; rollback cancelled.`
    });
  let resRaw = cur.raw;
  if (record.hadKey && record.previous !== null)
    resRaw = editJson(resRaw, ["env", "ANTHROPIC_BASE_URL"], record.previous);
  else {
    resRaw = editJson(resRaw, ["env", "ANTHROPIC_BASE_URL"], void 0);
    const after = parseJsonc(resRaw);
    if (after.ok && !record.hadEnv) {
      const e = after.value?.env;
      if (e && typeof e === "object" && !Array.isArray(e) && Object.keys(e).length === 0)
        resRaw = editJson(resRaw, ["env"], void 0);
    }
  }
  if (record.hadFile) {
    const check = parseJsonc(resRaw);
    if (!check.ok)
      throw new PlanError("integrity", {
        zh: "\u65E0\u6CD5\u6784\u9020\u5907\u4EFD\u5BF9\u5E94\u7684\u914D\u7F6E\u5185\u5BB9\uFF0C\u5DF2\u53D6\u6D88\u56DE\u6EDA\u3002",
        en: "Could not construct the backed-up content; rollback cancelled."
      });
  }
  const token = randomUUID();
  const expiresAt = Date.now() + 12e4;
  const preview = {
    token,
    title: { zh: "\u6062\u590D Claude Base URL \u4E0A\u6B21\u5907\u4EFD", en: "Restore last Claude Base URL backup" },
    files: [displayPath(env, path)],
    changes: [
      {
        target: { zh: "env.ANTHROPIC_BASE_URL", en: "env.ANTHROPIC_BASE_URL" },
        before: {
          zh: `env.ANTHROPIC_BASE_URL = ${parsed.value.env?.ANTHROPIC_BASE_URL ?? "\uFF08\u672A\u8BBE\u7F6E\uFF09"}`,
          en: `env.ANTHROPIC_BASE_URL = ${parsed.value.env?.ANTHROPIC_BASE_URL ?? "(unset)"}`
        },
        after: record.hadFile ? {
          zh: record.hadKey && record.previous !== null ? `env.ANTHROPIC_BASE_URL = ${record.previous}` : "\u79FB\u9664 env.ANTHROPIC_BASE_URL\uFF08\u6062\u590D\u4E3A\u672A\u8BBE\u7F6E\uFF09",
          en: record.hadKey && record.previous !== null ? `env.ANTHROPIC_BASE_URL = ${record.previous}` : "Remove env.ANTHROPIC_BASE_URL (restore to unset)"
        } : {
          zh: "\u5220\u9664\u672C\u6B21\u65B0\u5EFA\u7684\u914D\u7F6E\u6587\u4EF6",
          en: "Delete the config file created by TokenPilot"
        }
      }
    ],
    notes: [
      {
        zh: "\u4EC5\u5728\u5F53\u524D\u6587\u4EF6\u4ECD\u7B49\u4E8E\u4E0A\u6B21\u5199\u5165\u7ED3\u679C\u65F6\u6267\u884C\u56DE\u6EDA\uFF1B\u53EA\u4FEE\u6539\u4E0A\u8FF0\u4E00\u9879\u3002",
        en: "Rolls back only when the current file still matches the last write; only the key above changes."
      },
      {
        zh: "\u786E\u8BA4\u540E\u539F\u5B50\u5199\u5165\u5E76\u81EA\u52A8\u590D\u68C0\uFF1B\u4E24\u5206\u949F\u5185\u6709\u6548\u3002",
        en: "Confirmed writes are atomic and re-checked automatically; valid for two minutes."
      }
    ],
    expiresAt
  };
  return {
    preview,
    spec,
    expiresAt,
    async commit() {
      if (Date.now() > expiresAt) throw new PlanError("expired", expiredDetail());
      const now = readSafe(path);
      if (now.problem) throw new PlanError("unsafe", void 0);
      if (!now.exists || now.raw !== cur.raw) throw new PlanError("stale", guardDetail());
      if (hashState(now) !== record.afterHash)
        throw new PlanError("stale", {
          zh: "\u5F53\u524D\u6587\u4EF6\u4E0E\u4E0A\u6B21\u5199\u5165\u7ED3\u679C\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u62D2\u7EDD\u56DE\u6EDA\u3002",
          en: "The file no longer matches the last write; rollback refused."
        });
      try {
        if (record.hadFile) {
          writeAtomic(path, resRaw);
          const back = readSafe(path);
          const p = back.exists ? parseJsonc(back.raw) : { ok: false };
          if (!back.exists || back.raw !== resRaw || !p.ok) {
            await restoreFile(path, cur);
            throw new PlanError("integrity", {
              zh: "\u56DE\u6EDA\u5199\u5165\u540E\u590D\u68C0\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u5C1D\u8BD5\u6062\u590D\u56DE\u6EDA\u524D\u5185\u5BB9\u3002",
              en: "Post-write check failed after rollback; restored the pre-rollback content."
            });
          }
        } else {
          await restoreFile(path, { exists: false, raw: "" });
        }
      } catch (e) {
        if (e instanceof PlanError) throw e;
        throw new PlanError("write", void 0);
      }
      return { removeKey: key };
    }
  };
}

// src/detect.ts
function Lof(zhText, enText) {
  return { zh: zhText, en: enText };
}
var toolCache = /* @__PURE__ */ new Map();
async function cachedInfo(name, path, fresh) {
  if (!path) return { name, path: "", version: "", semver: null };
  const hit = toolCache.get(path);
  if (!fresh && hit && Date.now() - hit.at < 12e3) return hit.info;
  const info = await toolInfo(name, path);
  toolCache.set(path, { at: Date.now(), info });
  return info;
}
function firstExecutable(paths) {
  for (const p of paths) {
    if (!p) continue;
    try {
      const st = fs3.statSync(p);
      if (!st.isFile()) continue;
      fs3.accessSync(p, fs3.constants.X_OK);
      return p;
    } catch {
    }
  }
  return "";
}
function safeReal(p) {
  try {
    return fs3.realpathSync(p);
  } catch {
    return p;
  }
}
function isPlainObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function rtkState(tool) {
  if (!tool.path)
    return {
      state: "missing",
      note: Lof("\u672A\u627E\u5230 rtk \u53EF\u6267\u884C\u6587\u4EF6\uFF08PATH \u53CA\u5E38\u89C1\u76EE\u5F55\uFF09\u3002", "rtk executable not found (PATH and common directories).")
    };
  if (!tool.semver)
    return {
      state: "failed",
      note: Lof(
        `\u65E0\u6CD5\u8BFB\u53D6 rtk \u7248\u672C\uFF1A${versionErrText(tool, "zh")}`,
        `Could not read rtk version: ${versionErrText(tool, "en")}`
      )
    };
  if (cmpSemver(tool.semver, minSemver("1.4.0")) < 0)
    return {
      state: "outdated",
      note: Lof(
        `rtk ${tool.version} \u4F4E\u4E8E\u6700\u4F4E\u8981\u6C42 1.4.0\u3002`,
        `rtk ${tool.version} is older than the required 1.4.0.`
      )
    };
  return { state: "configured", note: Lof("", "") };
}
function versionErrText(tool, lang) {
  switch (tool.error) {
    case "timeout":
      return lang === "zh" ? "--version \u8D85\u65F6" : "--version timed out";
    case "spawn":
      return lang === "zh" ? "\u65E0\u6CD5\u6267\u884C --version" : "could not run --version";
    default:
      return lang === "zh" ? "--version \u672A\u8FD4\u56DE\u53EF\u8BFB\u7248\u672C" : "--version returned no readable version";
  }
}
function aggregate(segments) {
  const st = segments.map((s) => s.state);
  if (st.includes("failed")) return "failed";
  if (st.includes("outdated")) return "outdated";
  if (st.includes("missing")) return "missing";
  if (st.includes("unknown")) return "unknown";
  return "configured";
}
function statusLine(segments) {
  const ok = segments.filter((s) => s.state === "configured" || s.state === "verified").length;
  const rest = segments.length - ok;
  return {
    zh: `${ok}/${segments.length} \u6BB5\u5C31\u7EEA${rest ? `\uFF0C${rest} \u6BB5\u5F85\u5904\u7406` : ""}`,
    en: `${ok}/${segments.length} segments ready${rest ? `, ${rest} need attention` : ""}`
  };
}
function runtimeSegment(key, title, tool, env, now, opts) {
  if (!tool.path)
    return {
      key,
      title,
      state: opts.missingState ?? "missing",
      evidence: opts.missingEvidence ?? Lof(`\u672A\u627E\u5230 ${opts.name} \u53EF\u6267\u884C\u6587\u4EF6\u3002`, `${opts.name} executable not found.`),
      next: opts.missingNext,
      checkedAt: now
    };
  if (!tool.semver)
    return {
      key,
      title,
      state: "failed",
      evidence: Lof(
        `${opts.name} --version \u65E0\u6CD5\u8BFB\u53D6\uFF1A${versionErrText(tool, "zh")}\u3002`,
        `${opts.name} --version could not be read: ${versionErrText(tool, "en")}.`
      ),
      next: Lof("\u68C0\u67E5\u53EF\u6267\u884C\u6587\u4EF6\u5E76\u624B\u52A8\u8FD0\u884C --version \u540E\u5237\u65B0\u3002", "Check the executable and run --version manually, then refresh."),
      checkedAt: now
    };
  return {
    key,
    title,
    state: "configured",
    evidence: Lof(
      `${opts.name} ${tool.version} \xB7 ${displayPath(env, tool.path)}`,
      `${opts.name} ${tool.version} \xB7 ${displayPath(env, tool.path)}`
    ),
    checkedAt: now
  };
}
function loadClaude(env) {
  const path = join4(env.claudeDir, "settings.json");
  const read = readSafe(path);
  if (read.problem)
    return {
      path,
      read,
      parsed: null,
      doc: null,
      parsedOk: false,
      problem: Lof(
        `\u65E0\u6CD5\u5B89\u5168\u8BFB\u53D6 ${displayPath(env, path)}\uFF1A${read.detail ?? read.problem}\u3002`,
        `Cannot safely read ${displayPath(env, path)}: ${read.detail ?? read.problem}.`
      )
    };
  if (!read.exists)
    return { path, read, parsed: null, doc: null, parsedOk: false };
  const parsed = parseJsonc(read.raw);
  if (!parsed.ok)
    return {
      path,
      read,
      parsed,
      doc: null,
      parsedOk: false,
      problem: Lof(
        `${displayPath(env, path)} JSON \u89E3\u6790\u5931\u8D25\uFF1A${parsed.error}\u3002`,
        `Failed to parse ${displayPath(env, path)}: ${parsed.error}.`
      )
    };
  if (!isPlainObject(parsed.value))
    return {
      path,
      read,
      parsed,
      doc: null,
      parsedOk: false,
      problem: Lof(
        `${displayPath(env, path)} \u6839\u8282\u70B9\u4E0D\u662F JSON \u5BF9\u8C61\u3002`,
        `${displayPath(env, path)} root is not a JSON object.`
      )
    };
  return { path, read, parsed, doc: parsed.value, parsedOk: true };
}
function stripTomlComment(line) {
  let quote = "";
  let esc = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (quote === '"' && esc) {
        esc = false;
        continue;
      }
      if (quote === '"' && c === "\\") {
        esc = true;
        continue;
      }
      if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === "#") return line.slice(0, i);
  }
  return line;
}
function tomlStringValue(raw) {
  const s = raw.trim();
  if (s.startsWith('"')) {
    for (let i = 1; i < s.length; i++) {
      if (s[i] === "\\") {
        i++;
        continue;
      }
      if (s[i] === '"') {
        try {
          return JSON.parse(s.slice(0, i + 1));
        } catch {
          return s.slice(1, i);
        }
      }
    }
    return null;
  }
  if (s.startsWith("'")) {
    const end = s.indexOf("'", 1);
    return end > 0 ? s.slice(1, end) : null;
  }
  return null;
}
function unquoteKey(k) {
  const s = k.trim();
  if (s.startsWith('"') && s.endsWith('"') || s.startsWith("'") && s.endsWith("'"))
    return s.slice(1, -1);
  return s;
}
function parseToml(raw) {
  const top = {};
  const providers = {};
  let section = "";
  for (const original of raw.split(/\r?\n/)) {
    const line = stripTomlComment(original).trim();
    if (!line) continue;
    const sec = line.match(/^\[([^\]]+)\]$/);
    if (sec) {
      section = sec[1].trim();
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_.\-"']+)\s*=\s*(.+)$/);
    if (!kv) continue;
    const key = unquoteKey(kv[1]);
    const val = tomlStringValue(kv[2]);
    if (val === null) continue;
    if (!section) {
      top[key] = val;
      continue;
    }
    const mp = section.match(/^model_providers\.(.+)$/);
    if (mp) {
      const id = unquoteKey(mp[1]);
      const row = providers[id] ??= {};
      row[key] = val;
    }
  }
  return { top, providers };
}
function loadCodexConfig(env) {
  const path = join4(env.codexDir, "config.toml");
  const read = readSafe(path);
  if (read.problem || !read.exists)
    return { path, read, toml: null, problem: read.problem };
  return { path, read, toml: parseToml(read.raw), problem: void 0 };
}
function codexRouteOf(env) {
  const path = join4(env.codexDir, "config.toml");
  const read = readSafe(path);
  if (read.problem) return { route: null, read, problem: read.problem };
  if (!read.exists) return { route: null, read };
  const t = parseToml(read.raw);
  const mp = t.top.model_provider ?? "";
  let source = "";
  let baseUrl = "";
  if (mp && t.providers[mp]?.base_url) {
    source = `model_providers.${mp}.base_url`;
    baseUrl = t.providers[mp].base_url;
  } else if (t.top.openai_base_url) {
    source = "openai_base_url";
    baseUrl = t.top.openai_base_url;
  } else {
    const withBase = Object.entries(t.providers).filter(([, v]) => v.base_url);
    if (withBase.length === 1) {
      source = `model_providers.${withBase[0][0]}.base_url`;
      baseUrl = withBase[0][1].base_url;
    }
  }
  if (!baseUrl) return { route: null, read };
  const local = parseLocalUrl(baseUrl);
  return { route: { source, baseUrl, localPort: local ? local.port : null }, read };
}
function loadLiveState(env) {
  const path = join4(env.ccSwitchDir, "live-state.json");
  const read = readSafe(path);
  if (!read.exists || read.problem) return { claude: null, codex: null };
  const parsed = parseJsonc(read.raw);
  if (!parsed.ok || !isPlainObject(parsed.value)) return { claude: null, codex: null };
  const apps = parsed.value.apps;
  if (!isPlainObject(apps)) return { claude: null, codex: null };
  const get = (key) => {
    const a = apps[key];
    if (!isPlainObject(a)) return null;
    return {
      mode: typeof a.mode === "string" ? a.mode : "",
      attached: typeof a.attached === "boolean" ? a.attached : null
    };
  };
  return { claude: get("claude"), codex: get("codex") };
}
async function detectAll(env, backups, opts = {}) {
  const fresh = !!opts.fresh;
  const now = Date.now();
  const rtkPath = findExecutable(env, "rtk");
  const ecotokensPath = findExecutable(env, "ecotokens");
  const claudePath = findExecutable(env, "claude", [
    join4(env.claudeDir, "local", "claude"),
    join4(env.home, ".local/bin/claude")
  ]);
  const codexPath = findExecutable(env, "codex", [
    join4(env.codexDir, "packages/standalone/current/bin/codex"),
    join4(env.codexDir, "bin/codex"),
    join4(env.home, ".local/bin/codex")
  ]);
  const opencodePath = findExecutable(env, "opencode", [join4(env.home, ".opencode/bin/opencode")]);
  const proxyCandidates = [
    rtkPath ? join4(dirname2(safeReal(rtkPath)), "rtk-proxy") : "",
    join4(env.rtkSupportDir, "bin/rtk-proxy"),
    join4(env.home, ".local/bin/rtk-proxy"),
    ...env.pathDirs.map((d) => join4(d, "rtk-proxy"))
  ];
  const rtkProxyPath = firstExecutable(proxyCandidates);
  const [rtk, rtkProxy, ecotokens, claude, codex, opencode] = await Promise.all([
    cachedInfo("rtk", rtkPath, fresh),
    cachedInfo("rtk-proxy", rtkProxyPath, fresh),
    cachedInfo("ecotokens", ecotokensPath, fresh),
    cachedInfo("claude", claudePath, fresh),
    cachedInfo("codex", codexPath, fresh),
    cachedInfo("opencode", opencodePath, fresh)
  ]);
  const tools = { rtk, rtkProxy, ecotokens, claude, codex, opencode };
  const claudeCtx = loadClaude(env);
  const codexConfig = loadCodexConfig(env);
  const codexRoute = codexRouteOf(env);
  const codexHooksPath = join4(env.codexDir, "hooks.json");
  const codexHooksRead = readSafe(codexHooksPath);
  const codexHooksParsed = codexHooksRead.exists && !codexHooksRead.problem ? parseJsonc(codexHooksRead.raw) : null;
  const opencodeCtx = checkPlugins(env);
  const checks = {
    claude: checkHooks(env, "claude", claudeCtx.read.problem ? void 0 : claudeCtx.read.exists ? claudeCtx.read.raw : "{}"),
    codex: checkHooks(env, "codex", codexHooksRead.problem ? void 0 : codexHooksRead.exists ? codexHooksRead.raw : "{}")
  };
  const ccLive = loadLiveState(env);
  let claudeBaseVal = null;
  let claudeBaseErr;
  if (claudeCtx.parsedOk) {
    const doc = claudeCtx.doc;
    if (doc.env !== void 0 && !isPlainObject(doc.env)) {
      claudeBaseErr = Lof("env \u5B57\u6BB5\u4E0D\u662F\u5BF9\u8C61\uFF0C\u65E0\u6CD5\u786E\u8BA4 ANTHROPIC_BASE_URL\u3002", "The env field is not an object; ANTHROPIC_BASE_URL cannot be checked.");
    } else {
      const v = doc.env?.ANTHROPIC_BASE_URL;
      if (v !== void 0 && typeof v !== "string")
        claudeBaseErr = Lof("env.ANTHROPIC_BASE_URL \u4E0D\u662F\u5B57\u7B26\u4E32\u3002", "env.ANTHROPIC_BASE_URL is not a string.");
      else if (typeof v === "string") claudeBaseVal = v;
    }
  }
  const claudeLocalPort = claudeBaseVal ? parseLocalUrl(claudeBaseVal)?.port ?? null : null;
  const codexLocalPort = codexRoute.route?.localPort ?? null;
  let proxyPort = 8080;
  if (claudeLocalPort && claudeLocalPort !== 15721 && claudeLocalPort !== codexLocalPort)
    proxyPort = claudeLocalPort;
  const proxyTcp = await probeTcp(proxyPort);
  let proxyHealthy = false;
  let proxyHealthStatus = 0;
  let proxyHealthVersion = "";
  let adminRead = false;
  let adminUpstream = "";
  if (proxyTcp) {
    const health = await httpGetJson(proxyPort, "/health");
    proxyHealthStatus = health.status;
    if (health.status === 200 && isPlainObject(health.json) && health.json.status === "ok" && health.json.service === "rtk-proxy") {
      proxyHealthy = true;
      if (typeof health.json.version === "string") proxyHealthVersion = health.json.version;
      const admin = await httpGetJson(proxyPort, "/admin/settings");
      if (admin.status === 200 && isPlainObject(admin.json)) {
        adminRead = true;
        if (typeof admin.json.anthropic_upstream === "string")
          adminUpstream = admin.json.anthropic_upstream;
      }
    }
  }
  let ccPort = 15721;
  const upLocal = adminUpstream ? parseLocalUrl(adminUpstream) : null;
  if (proxyHealthy && upLocal) ccPort = upLocal.port;
  else if (codexLocalPort && codexLocalPort !== proxyPort) ccPort = codexLocalPort;
  else if (claudeLocalPort && claudeLocalPort !== proxyPort) ccPort = claudeLocalPort;
  const ccTcp = await probeTcp(ccPort);
  const net2 = {
    proxyPort,
    proxyTcp,
    proxyHealthy,
    proxyHealthStatus,
    proxyHealthVersion,
    adminRead,
    adminUpstream,
    ccPort,
    ccTcp,
    ccLive
  };
  const readHash = (r) => r.exists && !r.problem ? sha256(r.raw) : "none";
  const fingerprints = {
    claude: sha256(
      ["claude", claude.version, rtk.version, rtkProxy.version, readHash(claudeCtx.read), `${proxyPort}:${ccPort}`].join("|")
    ),
    codex: sha256(
      [
        "codex",
        codex.version,
        rtk.version,
        readHash(codexHooksRead),
        readHash(codexConfig.read),
        String(ccPort)
      ].join("|")
    ),
    opencode: sha256(
      [
        "opencode",
        opencode.version,
        ecotokens.version,
        opencodeCtx.hash
      ].join("|")
    )
  };
  const mkAction = (repair, label, tone) => ({
    repair,
    label,
    ...tone ? { tone } : {}
  });
  function applyHookAction(id, event, exists) {
    const label = id === "claude" ? event === "post" ? exists ? Lof("\u4FEE\u590D PostToolUse \u6CE8\u518C", "Repair PostToolUse registration") : Lof("\u6CE8\u518C PostToolUse Hook", "Register PostToolUse hook") : exists ? Lof("\u4FEE\u590D PreToolUse \u6CE8\u518C", "Repair PreToolUse registration") : Lof("\u6CE8\u518C PreToolUse Hook", "Register PreToolUse hook") : exists ? Lof("\u4FEE\u590D Codex Hook \u6CE8\u518C", "Repair Codex hook registration") : Lof("\u6CE8\u518C Codex Hook", "Register Codex hook registration");
    return mkAction({ id, target: "hook", ...event ? { event } : {}, mode: "apply" }, label);
  }
  function restoreHookAction(id, event) {
    const key = backupKey(id, "hook", event);
    if (!backups[key]) return null;
    return mkAction({ id, target: "hook", ...event ? { event } : {}, mode: "restore" }, Lof("\u6062\u590D\u4E0A\u6B21\u5907\u4EFD", "Restore last backup"));
  }
  function rtkCliSegment(nowAt) {
    const s = rtkState(tools.rtk);
    return {
      key: "rtkCli",
      title: Lof("RTK CLI\uFF08\u6700\u4F4E 1.4.0\uFF09", "RTK CLI (min 1.4.0)"),
      state: s.state,
      evidence: s.note.zh ? s.note : Lof(
        `rtk ${tools.rtk.version} \xB7 ${displayPath(env, tools.rtk.path)}`,
        `rtk ${tools.rtk.version} \xB7 ${displayPath(env, tools.rtk.path)}`
      ),
      next: s.state === "configured" ? void 0 : s.state === "missing" ? Lof("\u5B89\u88C5 RTK 1.4.0 \u6216\u66F4\u9AD8\u7248\u672C\u5E76\u786E\u4FDD rtk \u5728 PATH \u4E2D\u3002", "Install RTK 1.4.0 or newer and make sure rtk is on PATH.") : s.state === "outdated" ? Lof("\u5347\u7EA7 RTK \u5230 1.4.0 \u6216\u66F4\u9AD8\u7248\u672C\u540E\u5237\u65B0\u3002", "Upgrade RTK to 1.4.0 or newer, then refresh.") : Lof("\u624B\u52A8\u8FD0\u884C rtk --version \u68C0\u67E5\u53EF\u6267\u884C\u6587\u4EF6\u540E\u5237\u65B0\u3002", "Run rtk --version manually to check the executable, then refresh."),
      checkedAt: nowAt
    };
  }
  function hookCommandInfo(token, rtkPath2) {
    if (!token) return { ok: false, state: "unknown", note: Lof("\u65E0\u6CD5\u8BC6\u522B Hook \u547D\u4EE4\u4E2D\u7684 rtk \u8DEF\u5F84\u3002", "Could not parse the rtk path in the hook command.") };
    if (token === "rtk")
      return { ok: true, note: Lof("\u547D\u4EE4\u4E3A rtk hook\uFF08\u4F9D\u8D56 PATH \u4E2D\u7684 rtk\uFF09", "Command is rtk hook (relies on rtk in PATH)") };
    try {
      fs3.accessSync(token, fs3.constants.X_OK);
      if (!fs3.statSync(token).isFile())
        return { ok: false, state: "missing", note: Lof(`Hook \u6307\u5411\u7684 rtk \u4E0D\u53EF\u6267\u884C\uFF1A${displayPath(env, token)}`, `Hook points to a non-executable rtk: ${displayPath(env, token)}`) };
    } catch {
      return { ok: false, state: "missing", note: Lof(`Hook \u6307\u5411\u7684 rtk \u4E0D\u5B58\u5728\u6216\u4E0D\u53EF\u6267\u884C\uFF1A${displayPath(env, token)}`, `Hook rtk path is missing or not executable: ${displayPath(env, token)}`) };
    }
    if (!rtkPath2 || safeReal(token) !== safeReal(rtkPath2))
      return { ok: false, state: "unknown", note: Lof(`Hook \u6307\u5411\u53E6\u4E00\u4EFD rtk\uFF1A${displayPath(env, token)}`, `Hook points to another rtk: ${displayPath(env, token)}`) };
    return { ok: true, note: Lof("", "") };
  }
  function coverBash(matcher) {
    if (matcher === void 0) return { ok: true, note: "" };
    if (matcher.trim() === "*") return { ok: true, note: "" };
    const parts = matcher.split("|").map((s) => s.trim());
    return { ok: parts.includes("Bash"), note: matcher };
  }
  function scanRtkHooks(event, agent) {
    const check = checks[agent];
    return {
      error: check.problem ? Lof("\u65E0\u6CD5\u68C0\u67E5 " + check.problem, "Cannot inspect " + check.problem) : void 0,
      entries: check.entries.filter((e) => e.backend === "RTK" && e.event === event).map((e) => ({
        ...e,
        matcherOk: coverBash(e.matcher).ok,
        command: (e.observer ? "RTK Manager \u2192 " : "") + e.token + " hook " + agent
      }))
    };
  }
  function guardActions(segments, check) {
    const blocked = check.problem || check.disabled || check.entries.some((e) => e.backend === "EcoTokens");
    for (const seg of segments) {
      if (!seg.actions?.some((a) => a.repair.target === "hook" && a.repair.mode === "apply")) continue;
      if (!blocked) {
        const event = seg.key === "preHook" ? "PreToolUse" : "PostToolUse";
        if (!check.entries.some((e) => e.observer && e.event === event)) continue;
        seg.actions = seg.actions.filter((a) => a.repair.mode !== "apply");
        seg.next = Lof("RTK Manager \u89C2\u5BDF\u811A\u672C\u4E5F\u8C03\u7528 RTK\uFF0C\u8BF7\u624B\u52A8\u6838\u5BF9\u540C\u4E00\u4E8B\u4EF6\u662F\u5426\u91CD\u590D\u6CE8\u518C\u3002", "The RTK Manager observer also invokes RTK. Check this event for duplicate registrations manually.");
        continue;
      }
      seg.actions = seg.actions.filter((a) => a.repair.target !== "hook" || a.repair.mode !== "apply");
      seg.next = Lof("\u8BF7\u5148\u6838\u5BF9\u4E0A\u65B9\u63A5\u7BA1\u914D\u7F6E\uFF0C\u5DF2\u6682\u505C RTK Hook \u4FEE\u590D\u3002", "Review interception settings above before repairing RTK hooks.");
    }
  }
  function claudeHookSegment(event, nowAt) {
    const eventName = event === "post" ? "PostToolUse" : "PreToolUse";
    const key = event === "post" ? "postHook" : "preHook";
    const title = event === "post" ? Lof("PostToolUse \u8F93\u51FA\u538B\u7F29 Hook", "PostToolUse output hook") : Lof("PreToolUse \u547D\u4EE4\u6539\u5199 Hook", "PreToolUse rewrite hook");
    const base = { key, title, state: "missing", evidence: Lof("", ""), checkedAt: nowAt };
    const restore = restoreHookAction("claude", event);
    const withRestore = (seg) => {
      if (!restore) return seg;
      return { ...seg, actions: [...seg.actions ?? [], restore] };
    };
    if (claudeCtx.problem)
      return withRestore({
        ...base,
        state: "failed",
        evidence: claudeCtx.problem,
        next: Lof("\u5148\u624B\u52A8\u4FEE\u6B63 settings.json \u683C\u5F0F\u6216\u6743\u9650\uFF0C\u518D\u5237\u65B0\u3002", "Fix settings.json format or permissions manually, then refresh.")
      });
    if (!claudeCtx.read.exists)
      return withRestore({
        ...base,
        state: "missing",
        evidence: Lof("\u672A\u627E\u5230 ~/.claude/settings.json\u3002", "~/.claude/settings.json was not found."),
        next: Lof("\u901A\u8FC7\u4FEE\u590D\u5165\u53E3\u6CE8\u518C Hook\uFF0C\u7136\u540E\u91CD\u542F Claude Code\u3002", "Register the hook from the repair action, then restart Claude Code."),
        actions: [applyHookAction("claude", event, false)]
      });
    if (checks.claude.disabled)
      return withRestore({
        ...base,
        state: "missing",
        evidence: Lof(
          "\u914D\u7F6E\u4E2D disableAllHooks=true \u6216 hooks.enabled=false\uFF0C\u5DF2\u5168\u5C40\u505C\u7528\u6240\u6709 Hook\u3002",
          "disableAllHooks=true or hooks.enabled=false disables all hooks."
        ),
        next: Lof("\u624B\u52A8\u79FB\u9664\u505C\u7528\u6807\u5FD7\u540E\u91CD\u542F Claude Code\uFF1B\u63D2\u4EF6\u4E0D\u81EA\u52A8\u6539\u8FD9\u4E24\u4E2A\u6807\u5FD7\u3002", "Remove the disable flag manually and restart Claude Code; the plugin never changes these flags.")
      });
    const scan = scanRtkHooks(eventName, "claude");
    if (scan.error)
      return withRestore({
        ...base,
        state: "failed",
        evidence: scan.error,
        next: Lof("\u5148\u624B\u52A8\u4FEE\u6B63\u8BE5\u4E8B\u4EF6\u6BB5\u7684\u7ED3\u6784\uFF0C\u518D\u5237\u65B0\u3002", "Fix this event section manually, then refresh.")
      });
    if (!scan.entries.length)
      return withRestore({
        ...base,
        state: "missing",
        evidence: Lof(
          `hooks.${eventName} \u672A\u542F\u7528 rtk hook claude\u3002`,
          `hooks.${eventName} has no enabled rtk hook claude registration.`
        ),
        next: Lof("\u901A\u8FC7\u4FEE\u590D\u5165\u53E3\u6CE8\u518C\uFF0C\u7136\u540E\u91CD\u542F Claude Code\u3002", "Register from the repair action, then restart Claude Code."),
        actions: [applyHookAction("claude", event, false)]
      });
    const first = scan.entries[0];
    const pathInfo = hookCommandInfo(first.token, tools.rtk.path);
    const notes = [];
    const notesEn = [];
    if (!pathInfo.ok) {
      notes.push(pathInfo.note.zh);
      notesEn.push(pathInfo.note.en);
    } else if (pathInfo.note.zh) {
      notes.push(pathInfo.note.zh);
      notesEn.push(pathInfo.note.en);
    }
    if (!first.matcherOk) {
      notes.push(`matcher=${first.matcher ?? "(\u672A\u8BBE\u7F6E)"} \u672A\u8986\u76D6 Bash`);
      notesEn.push(`matcher=${first.matcher ?? "(unset)"} does not cover Bash`);
    }
    if (scan.entries.length > 1) {
      notes.push(`\u68C0\u6D4B\u5230 ${scan.entries.length} \u6761\u91CD\u590D\u6CE8\u518C`);
      notesEn.push(`${scan.entries.length} duplicate registrations detected`);
    }
    if (!pathInfo.ok || !first.matcherOk)
      return withRestore({
        ...base,
        state: pathInfo.state ?? "unknown",
        evidence: Lof(
          `hooks.${eventName} \u5DF2\u53D1\u73B0 RTK \u6761\u76EE\uFF0C\u4F46\uFF1A${notes.join("\uFF1B")}\u3002`,
          `An RTK entry exists in hooks.${eventName}, but: ${notesEn.join("; ")}.`
        ),
        next: Lof("\u7528\u4FEE\u590D\u5165\u53E3\u66FF\u6362\u4E3A\u89C4\u8303\u6761\u76EE\uFF08matcher \u4E0E\u53EF\u6267\u884C\u8DEF\u5F84\uFF09\uFF0C\u7136\u540E\u91CD\u542F Claude Code\u3002", "Replace it with the canonical entry (matcher and executable path) from the repair action, then restart Claude Code."),
        actions: [applyHookAction("claude", event, true)]
      });
    return withRestore({
      ...base,
      state: "configured",
      evidence: Lof(
        `hooks.${eventName} \xB7 matcher=${first.matcher ?? "(\u672A\u8BBE\u7F6E)"} \xB7 ${first.command}${notes.length ? "\uFF1B" + notes.join("\uFF1B") : ""}`,
        `hooks.${eventName} \xB7 matcher=${first.matcher ?? "(unset)"} \xB7 ${first.command}${notesEn.length ? "; " + notesEn.join("; ") : ""}`
      ),
      ...scan.entries.length > 1 ? { next: Lof("\u5B58\u5728\u91CD\u590D\u6CE8\u518C\uFF0C\u53EF\u7528\u4FEE\u590D\u5165\u53E3\u5F52\u4E00\u5316\u540E\u91CD\u542F Claude Code\u3002", "Duplicates exist; normalize them from the repair action and restart Claude Code.") } : {},
      ...scan.entries.length > 1 ? { actions: [applyHookAction("claude", event, true)] } : {}
    });
  }
  function claudeBaseSegment(nowAt) {
    const base = {
      key: "baseUrl",
      title: Lof("Claude Base URL \u6307\u5411", "Claude Base URL target"),
      state: "missing",
      evidence: Lof("", ""),
      checkedAt: nowAt
    };
    const restoreKey = backups["claude.baseUrl"] ? mkAction({ id: "claude", target: "baseUrl", mode: "restore" }, Lof("\u6062\u590D Base URL \u5907\u4EFD", "Restore Base URL backup")) : null;
    const add = (seg, apply) => {
      const acts = [];
      if (apply)
        acts.push(
          mkAction(
            { id: "claude", target: "baseUrl", mode: "apply" },
            Lof(`\u5C06 Base URL \u6307\u5411 127.0.0.1:${proxyPort}`, `Point Base URL to 127.0.0.1:${proxyPort}`)
          )
        );
      if (restoreKey) acts.push(restoreKey);
      return acts.length ? { ...seg, actions: acts } : seg;
    };
    if (claudeCtx.problem) return add({ ...base, state: "failed", evidence: claudeCtx.problem }, false);
    if (!claudeCtx.read.exists)
      return add(
        {
          ...base,
          state: "missing",
          evidence: Lof("\u672A\u627E\u5230 ~/.claude/settings.json\uFF0C\u672A\u8BBE\u7F6E ANTHROPIC_BASE_URL\u3002", "~/.claude/settings.json was not found; ANTHROPIC_BASE_URL is unset."),
          next: Lof(`\u5C06 Base URL \u6307\u5411 http://127.0.0.1:${proxyPort}\uFF08\u9700\u5148\u8BA9 RTK Proxy \u76D1\u542C\u8BE5\u7AEF\u53E3\uFF09\u3002`, `Point Base URL to http://127.0.0.1:${proxyPort} (RTK Proxy must listen there first).`)
        },
        true
      );
    if (claudeBaseErr) return add({ ...base, state: "failed", evidence: claudeBaseErr }, false);
    const procBase = (process.env.ANTHROPIC_BASE_URL || "").trim();
    if (procBase && procBase !== claudeBaseVal)
      return add(
        {
          ...base,
          state: "unknown",
          evidence: Lof(
            `\u8FDB\u7A0B\u73AF\u5883\u53D8\u91CF ANTHROPIC_BASE_URL=${procBase} \u8986\u76D6\u4E86\u6587\u4EF6\u8BBE\u7F6E\uFF08\u6587\u4EF6\u503C\uFF1A${claudeBaseVal ?? "\u672A\u8BBE\u7F6E"}\uFF09\uFF1B\u63D2\u4EF6\u65E0\u6CD5\u4FEE\u6539\u8FDB\u7A0B\u73AF\u5883\u3002`,
            `Process env ANTHROPIC_BASE_URL=${procBase} overrides the file setting (file value: ${claudeBaseVal ?? "unset"}); the plugin cannot change the process environment.`
          ),
          next: Lof("\u5728\u542F\u52A8 Claude/Orca \u7684\u73AF\u5883\u4E2D\u8C03\u6574\u8BE5\u53D8\u91CF\u540E\u91CD\u542F\u3002", "Adjust that variable in the environment that starts Claude/Orca, then restart.")
        },
        false
      );
    if (!claudeBaseVal)
      return add(
        {
          ...base,
          state: "missing",
          evidence: Lof("env.ANTHROPIC_BASE_URL \u672A\u8BBE\u7F6E\u3002", "env.ANTHROPIC_BASE_URL is unset."),
          next: Lof(`\u901A\u8FC7\u4FEE\u590D\u5165\u53E3\u6307\u5411 http://127.0.0.1:${proxyPort}\u3002`, `Point it to http://127.0.0.1:${proxyPort} from the repair action.`)
        },
        true
      );
    const local = parseLocalUrl(claudeBaseVal);
    if (local && local.port === proxyPort)
      return add(
        {
          ...base,
          state: "configured",
          evidence: Lof(
            `env.ANTHROPIC_BASE_URL = ${claudeBaseVal}\uFF08\u6307\u5411\u672C\u5730 RTK Proxy \u7AEF\u53E3 ${proxyPort}\uFF09`,
            `env.ANTHROPIC_BASE_URL = ${claudeBaseVal} (points to local RTK Proxy port ${proxyPort})`
          )
        },
        false
      );
    return add(
      {
        ...base,
        state: "missing",
        evidence: Lof(
          `env.ANTHROPIC_BASE_URL = ${claudeBaseVal}${local ? `\uFF08\u672C\u5730\u7AEF\u53E3 ${local.port}\uFF0C\u4E0D\u662F RTK Proxy \u7AEF\u53E3 ${proxyPort}\uFF09` : `\uFF08\u672A\u6307\u5411\u672C\u5730 RTK Proxy \u7AEF\u53E3 ${proxyPort}\uFF09`}`,
          `env.ANTHROPIC_BASE_URL = ${claudeBaseVal}${local ? ` (local port ${local.port}, not RTK Proxy port ${proxyPort})` : ` (does not point to local RTK Proxy port ${proxyPort})`}`
        ),
        next: Lof(`\u901A\u8FC7\u4FEE\u590D\u5165\u53E3\u6307\u5411 http://127.0.0.1:${proxyPort}\uFF1B\u9700\u5148\u786E\u4FDD\u4EE3\u7406\u76D1\u542C\u8BE5\u7AEF\u53E3\u3002`, `Point it to http://127.0.0.1:${proxyPort} from the repair action; make sure the proxy listens there first.`)
      },
      true
    );
  }
  function proxyListenSegment(nowAt) {
    const base = {
      key: "proxyListen",
      title: Lof("RTK Proxy \u76D1\u542C\u4E0E\u5065\u5EB7", "RTK Proxy listener & health"),
      state: "missing",
      evidence: Lof("", ""),
      checkedAt: nowAt
    };
    if (proxyHealthy)
      return {
        ...base,
        state: "configured",
        evidence: Lof(
          `GET http://127.0.0.1:${proxyPort}/health \u2192 service=rtk-proxy, status=ok${proxyHealthVersion ? `, version=${proxyHealthVersion}` : ""}${tools.rtkProxy.version ? `\uFF1B\u4E8C\u8FDB\u5236 rtk-proxy ${tools.rtkProxy.version}` : ""}`,
          `GET http://127.0.0.1:${proxyPort}/health \u2192 service=rtk-proxy, status=ok${proxyHealthVersion ? `, version=${proxyHealthVersion}` : ""}${tools.rtkProxy.version ? `; binary rtk-proxy ${tools.rtkProxy.version}` : ""}`
        )
      };
    if (!proxyTcp)
      return {
        ...base,
        state: "missing",
        evidence: tools.rtkProxy.path ? Lof(
          `127.0.0.1:${proxyPort} \u672A\u76D1\u542C\uFF08\u8FDE\u63A5\u88AB\u62D2\u7EDD\u6216\u8D85\u65F6\uFF09\uFF1B\u5DF2\u627E\u5230 rtk-proxy ${tools.rtkProxy.version || ""}\u3002`,
          `127.0.0.1:${proxyPort} is not listening (refused or timed out); rtk-proxy ${tools.rtkProxy.version || ""} was found.`
        ) : Lof(
          `\u672A\u627E\u5230 rtk-proxy \u53EF\u6267\u884C\u6587\u4EF6\uFF0C\u4E14 127.0.0.1:${proxyPort} \u672A\u76D1\u542C\u3002`,
          `rtk-proxy executable was not found and 127.0.0.1:${proxyPort} is not listening.`
        ),
        next: Lof(
          `\u624B\u52A8\u5B89\u88C5/\u542F\u52A8 rtk-proxy \u76D1\u542C 127.0.0.1:${proxyPort} \u540E\u5237\u65B0\uFF1B\u63D2\u4EF6\u4E0D\u5B89\u88C5\u3001\u4E0D\u542F\u505C\u670D\u52A1\u3002`,
          `Install/start rtk-proxy on 127.0.0.1:${proxyPort} manually, then refresh; the plugin never installs or toggles services.`
        )
      };
    return {
      ...base,
      state: "unknown",
      evidence: Lof(
        `127.0.0.1:${proxyPort} \u5DF2\u76D1\u542C\uFF0C\u4F46 GET /health \u672A\u786E\u8BA4\u4E3A rtk-proxy\uFF08HTTP ${proxyHealthStatus}\uFF09\u3002`,
        `127.0.0.1:${proxyPort} is listening, but GET /health did not identify rtk-proxy (HTTP ${proxyHealthStatus}).`
      ),
      next: Lof("\u786E\u8BA4\u8BE5\u7AEF\u53E3\u672A\u88AB\u5176\u4ED6\u7A0B\u5E8F\u5360\u7528\u540E\u5237\u65B0\u3002", "Make sure no other program occupies this port, then refresh.")
    };
  }
  function proxyUpstreamSegment(nowAt) {
    const base = {
      key: "proxyUpstream",
      title: Lof("Anthropic \u4E0A\u6E38 \u2192 CC Switch", "Anthropic upstream \u2192 CC Switch"),
      state: "unknown",
      evidence: Lof("", ""),
      checkedAt: nowAt
    };
    if (!proxyHealthy)
      return {
        ...base,
        evidence: Lof("RTK Proxy \u672A\u5065\u5EB7\u8FD0\u884C\uFF0C\u65E0\u6CD5\u8BFB\u53D6 /admin/settings \u7684 anthropic_upstream\u3002", "RTK Proxy is not healthy; cannot read anthropic_upstream from /admin/settings."),
        next: Lof("\u542F\u52A8/\u4FEE\u590D RTK Proxy \u540E\u5237\u65B0\u3002", "Start/fix RTK Proxy, then refresh.")
      };
    if (!adminRead)
      return {
        ...base,
        evidence: Lof("GET /admin/settings \u672A\u8FD4\u56DE\u53EF\u89E3\u6790\u7684 JSON\uFF0C\u65E0\u6CD5\u786E\u8BA4\u4E0A\u6E38\u3002", "GET /admin/settings returned no parseable JSON; upstream is unconfirmed."),
        next: Lof("\u624B\u52A8\u6838\u5BF9 RTK Proxy \u8BBE\u7F6E\u540E\u5237\u65B0\u3002", "Check the RTK Proxy settings manually, then refresh.")
      };
    const up = adminUpstream.trim();
    if (!up)
      return {
        ...base,
        state: "missing",
        evidence: Lof("RTK Proxy \u672A\u8BBE\u7F6E anthropic_upstream\u3002", "RTK Proxy has no anthropic_upstream."),
        next: Lof(`\u5728 RTK Proxy \u8BBE\u7F6E\u4E2D\u6307\u5411 CC Switch \u672C\u5730\u7AEF\u53E3 ${ccPort}\uFF1B\u63D2\u4EF6\u4E0D\u4FEE\u6539\u4EE3\u7406\u914D\u7F6E\u3002`, `Point it to the local CC Switch port ${ccPort} in RTK Proxy settings; the plugin does not change proxy config.`)
      };
    const local = parseLocalUrl(up);
    if (local)
      return {
        ...base,
        state: "configured",
        evidence: Lof(
          `anthropic_upstream = ${up}\uFF08\u672C\u5730\u7AEF\u53E3 ${local.port}${local.port === 15721 ? "\uFF0CCC Switch \u9ED8\u8BA4" : ""}\uFF09`,
          `anthropic_upstream = ${up} (local port ${local.port}${local.port === 15721 ? ", CC Switch default" : ""})`
        )
      };
    return {
      ...base,
      state: "missing",
      evidence: Lof(
        `anthropic_upstream = ${up}\uFF08\u4E0D\u662F\u672C\u5730 CC Switch \u7AEF\u53E3 ${ccPort}\uFF09`,
        `anthropic_upstream = ${up} (not local CC Switch port ${ccPort})`
      ),
      next: Lof(`\u5728 RTK Proxy \u8BBE\u7F6E\u4E2D\u5C06 Anthropic \u4E0A\u6E38\u6307\u5411 CC Switch \u672C\u5730\u7AEF\u53E3 ${ccPort}\u3002`, `Point the RTK Proxy Anthropic upstream to local CC Switch port ${ccPort}.`)
    };
  }
  function ccListenSegment(liveKey, nowAt, label) {
    const base = {
      key: "ccListen",
      title: label,
      state: "missing",
      evidence: Lof("", ""),
      checkedAt: nowAt
    };
    if (!ccTcp)
      return {
        ...base,
        evidence: Lof(
          `TCP 127.0.0.1:${ccPort} \u672A\u76D1\u542C${ccPort === 15721 ? "\uFF08CC Switch \u9ED8\u8BA4 15721\uFF09" : `\uFF08\u63A8\u5BFC\u7684 CC Switch \u7AEF\u53E3 ${ccPort}\uFF09`}\u3002`,
          `TCP 127.0.0.1:${ccPort} is not listening${ccPort === 15721 ? " (CC Switch default 15721)" : ` (derived CC Switch port ${ccPort})`}.`
        ),
        next: Lof(
          `\u542F\u52A8 CC Switch \u5E76\u786E\u8BA4\u5176\u672C\u5730\u4EE3\u7406\u7AEF\u53E3\u4E3A ${ccPort}\uFF1B\u63D2\u4EF6\u4E0D\u542F\u505C\u670D\u52A1\u3001\u4E0D\u6539\u7AEF\u53E3\u3002`,
          `Start CC Switch and confirm its local proxy port is ${ccPort}; the plugin never toggles services or changes ports.`
        )
      };
    const live = ccLive[liveKey];
    if (live && (live.mode !== "proxy" || live.attached === false))
      return {
        ...base,
        state: "unknown",
        evidence: Lof(
          `TCP 127.0.0.1:${ccPort} \u53EF\u8FDE\u63A5\uFF1B\u4F46 CC Switch live-state \u663E\u793A ${liveKey} mode=${live.mode}${live.attached === false ? "\u3001attached=false" : ""}\uFF0C\u4E0E\u4EE3\u7406\u94FE\u8DEF\u4E0D\u7B26\u3002`,
          `TCP 127.0.0.1:${ccPort} is reachable; but CC Switch live-state shows ${liveKey} mode=${live.mode}${live.attached === false ? ", attached=false" : ""}, inconsistent with the proxy chain.`
        ),
        next: Lof(`\u5728 CC Switch \u4E2D\u4E3A ${liveKey} \u542F\u7528\u4EE3\u7406\u8DEF\u7531\u540E\u5237\u65B0\u3002`, `Enable proxy routing for ${liveKey} in CC Switch, then refresh.`)
      };
    const liveNote = live && live.mode === "proxy" && live.attached === true ? Lof(`\uFF1Blive-state: ${liveKey} mode=proxy\u3001attached=true`, `; live-state: ${liveKey} mode=proxy, attached=true`) : Lof("", "");
    return {
      ...base,
      state: "configured",
      evidence: Lof(
        `TCP 127.0.0.1:${ccPort} \u53EF\u8FDE\u63A5${ccPort === 15721 ? "\uFF08\u9ED8\u8BA4\u7AEF\u53E3\uFF09" : ""}${liveNote.zh}`,
        `TCP 127.0.0.1:${ccPort} is reachable${ccPort === 15721 ? " (default port)" : ""}${liveNote.en}`
      )
    };
  }
  const claudeSegments = [
    interception("claude", checks.claude, now),
    runtimeSegment("runtime", Lof("Claude Code CLI", "Claude Code CLI"), tools.claude, env, now, {
      name: "claude",
      missingNext: Lof("\u5B89\u88C5 Claude Code \u5E76\u786E\u4FDD claude \u5728 PATH \u4E2D\u3002", "Install Claude Code and make sure claude is on PATH.")
    }),
    rtkCliSegment(now),
    claudeHookSegment("pre", now),
    claudeHookSegment("post", now),
    claudeBaseSegment(now),
    proxyListenSegment(now),
    proxyUpstreamSegment(now),
    ccListenSegment("claude", now, Lof("CC Switch \u76D1\u542C\uFF08Claude \u8DEF\u7531\uFF09", "CC Switch listener (Claude route)"))
  ];
  guardActions(claudeSegments, checks.claude);
  const claudeReport = {
    id: "claude",
    name: "Claude Code",
    state: aggregate(claudeSegments),
    version: tools.claude.version,
    bin: displayPath(env, tools.claude.path),
    configPath: displayPath(env, claudeCtx.path),
    statusLine: statusLine(claudeSegments),
    segments: claudeSegments,
    checkedAt: now
  };
  const codexHookSegments = [];
  {
    const key = "preHook";
    const title = Lof("PreToolUse \u547D\u4EE4\u6539\u5199 Hook", "PreToolUse rewrite hook");
    const restore = restoreHookAction("codex", void 0);
    const withRestore = (seg) => {
      if (!restore) return seg;
      return { ...seg, actions: [...seg.actions ?? [], restore] };
    };
    const base = { key, title, state: "missing", evidence: Lof("", ""), checkedAt: now };
    if (codexConfig.problem)
      codexHookSegments.push(
        withRestore({
          ...base,
          state: "failed",
          evidence: Lof(`\u65E0\u6CD5\u5B89\u5168\u8BFB\u53D6 ~/.codex \u914D\u7F6E\uFF1A${codexConfig.problem}\u3002`, `Cannot safely read ~/.codex config: ${codexConfig.problem}.`),
          next: Lof("\u5148\u624B\u52A8\u4FEE\u6B63\u6587\u4EF6\u6743\u9650\u6216\u7C7B\u578B\u540E\u5237\u65B0\u3002", "Fix file permissions or type manually, then refresh.")
        })
      );
    else if (!codexHooksRead.exists)
      codexHookSegments.push(
        withRestore({
          ...base,
          state: "missing",
          evidence: Lof("\u672A\u627E\u5230 ~/.codex/hooks.json\u3002", "~/.codex/hooks.json was not found."),
          next: Lof("\u901A\u8FC7\u4FEE\u590D\u5165\u53E3\u6CE8\u518C PreToolUse\uFF0C\u7136\u540E\u91CD\u542F Codex \u5E76\u786E\u8BA4\u4FE1\u4EFB\u63D0\u793A\u3002", "Register PreToolUse from the repair action, then restart Codex and confirm any trust prompt."),
          actions: [applyHookAction("codex", void 0, false)]
        })
      );
    else if (codexHooksRead.problem)
      codexHookSegments.push(
        withRestore({
          ...base,
          state: "failed",
          evidence: Lof(`\u65E0\u6CD5\u5B89\u5168\u8BFB\u53D6 ~/.codex/hooks.json\uFF1A${codexHooksRead.detail ?? codexHooksRead.problem}\u3002`, `Cannot safely read ~/.codex/hooks.json: ${codexHooksRead.detail ?? codexHooksRead.problem}.`)
        })
      );
    else if (!codexHooksParsed || !codexHooksParsed.ok || !isPlainObject(codexHooksParsed.value))
      codexHookSegments.push(
        withRestore({
          ...base,
          state: "failed",
          evidence: Lof(
            `hooks.json \u89E3\u6790\u5931\u8D25\uFF1A${codexHooksParsed && !codexHooksParsed.ok ? codexHooksParsed.error : "\u6839\u8282\u70B9\u4E0D\u662F\u5BF9\u8C61"}\u3002`,
            `hooks.json failed to parse: ${codexHooksParsed && !codexHooksParsed.ok ? codexHooksParsed.error : "root is not an object"}.`
          ),
          next: Lof("\u5148\u624B\u52A8\u4FEE\u6B63 hooks.json \u540E\u5237\u65B0\u3002", "Fix hooks.json manually, then refresh.")
        })
      );
    else {
      if (checks.codex.disabled)
        codexHookSegments.push(
          withRestore({
            ...base,
            state: "missing",
            evidence: Lof("hooks.json \u6216 config.toml \u5DF2\u5168\u5C40\u505C\u7528 Hook\u3002", "Hooks are disabled in hooks.json or config.toml."),
            next: Lof("\u624B\u52A8\u79FB\u9664\u505C\u7528\u6807\u5FD7\u540E\u91CD\u542F Codex\uFF1B\u63D2\u4EF6\u4E0D\u6539\u8FD9\u4E24\u4E2A\u6807\u5FD7\u3002", "Remove the disable flag manually and restart Codex; the plugin never changes these flags.")
          })
        );
      else {
        const scan = scanRtkHooks("PreToolUse", "codex");
        const trustNote = codexConfig.read.exists && !codexConfig.read.problem && /hooks\.state/i.test(codexConfig.read.raw) && /pre_tool_use/i.test(codexConfig.read.raw) ? "" : codexConfig.read.exists ? "\uFF1Bconfig.toml \u672A\u89C1 pre_tool_use \u7684 hooks.state \u4FE1\u4EFB\u8BB0\u5F55\uFF0C\u9996\u6B21\u8FD0\u884C\u53EF\u80FD\u8981\u6C42\u786E\u8BA4" : "";
        const trustNoteEn = codexConfig.read.exists && !codexConfig.read.problem && /hooks\.state/i.test(codexConfig.read.raw) && /pre_tool_use/i.test(codexConfig.read.raw) ? "" : codexConfig.read.exists ? "; config.toml has no hooks.state trust record for pre_tool_use; Codex may ask for confirmation on first run" : "";
        if (scan.error)
          codexHookSegments.push(
            withRestore({
              ...base,
              state: "failed",
              evidence: scan.error,
              next: Lof("\u5148\u624B\u52A8\u4FEE\u6B63 hooks.json \u7ED3\u6784\u540E\u5237\u65B0\u3002", "Fix the hooks.json structure manually, then refresh.")
            })
          );
        else if (!scan.entries.length)
          codexHookSegments.push(
            withRestore({
              ...base,
              state: "missing",
              evidence: Lof(
                `hooks.PreToolUse \u672A\u542F\u7528 rtk hook codex${trustNote}\u3002`,
                `hooks.PreToolUse has no enabled rtk hook codex registration${trustNoteEn}.`
              ),
              next: Lof("\u901A\u8FC7\u4FEE\u590D\u5165\u53E3\u6CE8\u518C\uFF0C\u7136\u540E\u91CD\u542F Codex \u5E76\u786E\u8BA4\u4FE1\u4EFB\u63D0\u793A\u3002", "Register from the repair action, then restart Codex and confirm trust."),
              actions: [applyHookAction("codex", void 0, false)]
            })
          );
        else {
          const first = scan.entries[0];
          const pathInfo = hookCommandInfo(first.token, tools.rtk.path);
          const notes = [];
          const notesEn = [];
          if (!pathInfo.ok) {
            notes.push(pathInfo.note.zh);
            notesEn.push(pathInfo.note.en);
          }
          if (!first.matcherOk) {
            notes.push(`matcher=${first.matcher ?? "(\u672A\u8BBE\u7F6E)"} \u672A\u8986\u76D6 Bash`);
            notesEn.push(`matcher=${first.matcher ?? "(unset)"} does not cover Bash`);
          }
          if (scan.entries.length > 1) {
            notes.push(`\u68C0\u6D4B\u5230 ${scan.entries.length} \u6761\u91CD\u590D\u6CE8\u518C`);
            notesEn.push(`${scan.entries.length} duplicate registrations detected`);
          }
          if (!pathInfo.ok || !first.matcherOk)
            codexHookSegments.push(
              withRestore({
                ...base,
                state: pathInfo.state ?? "unknown",
                evidence: Lof(
                  `hooks.PreToolUse \u5DF2\u53D1\u73B0 RTK \u6761\u76EE\uFF0C\u4F46\uFF1A${notes.join("\uFF1B")}${trustNote}\u3002`,
                  `An RTK entry exists in hooks.PreToolUse, but: ${notesEn.join("; ")}${trustNoteEn}.`
                ),
                next: Lof("\u7528\u4FEE\u590D\u5165\u53E3\u66FF\u6362\u4E3A\u89C4\u8303\u6761\u76EE\u540E\u91CD\u542F Codex\u3002", "Replace it with the canonical entry from the repair action, then restart Codex."),
                actions: [applyHookAction("codex", void 0, true)]
              })
            );
          else
            codexHookSegments.push(
              withRestore({
                ...base,
                state: "configured",
                evidence: Lof(
                  `hooks.PreToolUse \xB7 matcher=${first.matcher ?? "(\u672A\u8BBE\u7F6E)"} \xB7 ${first.command}${notes.length ? "\uFF1B" + notes.join("\uFF1B") : ""}${trustNote}`,
                  `hooks.PreToolUse \xB7 matcher=${first.matcher ?? "(unset)"} \xB7 ${first.command}${notesEn.length ? "; " + notesEn.join("; ") : ""}${trustNoteEn}`
                ),
                ...scan.entries.length > 1 ? {
                  next: Lof("\u5B58\u5728\u91CD\u590D\u6CE8\u518C\uFF0C\u53EF\u7528\u4FEE\u590D\u5165\u53E3\u5F52\u4E00\u5316\u540E\u91CD\u542F Codex\u3002", "Duplicates exist; normalize them from the repair action and restart Codex."),
                  actions: [applyHookAction("codex", void 0, true)]
                } : {}
              })
            );
        }
      }
    }
  }
  let codexRouteSeg;
  {
    const base = {
      key: "route",
      title: Lof("CC Switch \u8DEF\u7531\uFF08config.toml\uFF09", "CC Switch route (config.toml)"),
      state: "missing",
      evidence: Lof("", ""),
      checkedAt: now
    };
    if (codexRoute.problem)
      codexRouteSeg = {
        ...base,
        state: "failed",
        evidence: Lof(`\u65E0\u6CD5\u5B89\u5168\u8BFB\u53D6 ~/.codex/config.toml\uFF1A${codexRoute.problem}\u3002`, `Cannot safely read ~/.codex/config.toml: ${codexRoute.problem}.`),
        next: Lof("\u5148\u624B\u52A8\u4FEE\u6B63\u6587\u4EF6\u6743\u9650\u6216\u7C7B\u578B\u540E\u5237\u65B0\u3002", "Fix file permissions or type manually, then refresh.")
      };
    else if (!codexRoute.read.exists)
      codexRouteSeg = {
        ...base,
        evidence: Lof("\u672A\u627E\u5230 ~/.codex/config.toml\u3002", "~/.codex/config.toml was not found."),
        next: Lof("\u5728 CC Switch \u4E2D\u4E3A Codex \u542F\u7528\u672C\u5730\u4EE3\u7406\u8DEF\u7531\uFF1B\u63D2\u4EF6\u4E0D\u6539\u5199 Codex \u8DEF\u7531\u3002", "Enable local proxy routing for Codex in CC Switch; the plugin does not rewrite Codex routes.")
      };
    else if (!codexRoute.route)
      codexRouteSeg = {
        ...base,
        evidence: Lof(
          "config.toml \u672A\u627E\u5230 model_provider \u2192 base_url\u3001openai_base_url \u6216\u552F\u4E00\u7684 model_providers.*.base_url\u3002",
          "config.toml has no model_provider \u2192 base_url, openai_base_url, or single model_providers.*.base_url."
        ),
        next: Lof("\u5728 CC Switch \u4E2D\u4E3A Codex \u542F\u7528\u672C\u5730\u4EE3\u7406\u8DEF\u7531\u540E\u5237\u65B0\u3002", "Enable local proxy routing for Codex in CC Switch, then refresh.")
      };
    else {
      const rt = codexRoute.route;
      if (rt.localPort === null)
        codexRouteSeg = {
          ...base,
          evidence: Lof(
            `${rt.source} = ${rt.baseUrl}\uFF08\u4E0D\u662F\u672C\u5730 CC Switch \u8DEF\u7531\uFF09`,
            `${rt.source} = ${rt.baseUrl} (not a local CC Switch route)`
          ),
          next: Lof(`\u5728 CC Switch \u4E2D\u4E3A Codex \u542F\u7528\u672C\u5730\u4EE3\u7406\u8DEF\u7531\uFF08\u9ED8\u8BA4\u7AEF\u53E3 ${ccPort}\uFF09\uFF1B\u63D2\u4EF6\u4E0D\u6539\u5199\u3002`, `Enable local proxy routing for Codex in CC Switch (default port ${ccPort}); the plugin does not rewrite it.`)
        };
      else if (rt.localPort === proxyPort && proxyPort !== ccPort)
        codexRouteSeg = {
          ...base,
          evidence: Lof(
            `${rt.source} = ${rt.baseUrl}\uFF08\u6307\u5411 RTK Proxy \u7AEF\u53E3 ${proxyPort}\uFF0CCodex \u5E94\u76F4\u8FDE CC Switch\uFF09`,
            `${rt.source} = ${rt.baseUrl} (points to RTK Proxy port ${proxyPort}; Codex should use CC Switch directly)`
          ),
          next: Lof(`\u6539\u4E3A CC Switch \u672C\u5730\u7AEF\u53E3 ${ccPort}\uFF08\u5982\u901A\u8FC7 CC Switch \u542F\u7528\u8DEF\u7531\uFF09\uFF1B\u63D2\u4EF6\u4E0D\u6539\u5199 Codex \u8DEF\u7531\u3002`, `Change it to local CC Switch port ${ccPort} (e.g. enable routing in CC Switch); the plugin does not rewrite Codex routes.`)
        };
      else if (rt.localPort !== ccPort)
        codexRouteSeg = {
          ...base,
          evidence: Lof(
            `${rt.source} = ${rt.baseUrl}\uFF08\u672C\u5730\u7AEF\u53E3 ${rt.localPort}\uFF0C\u4E0E CC Switch \u7AEF\u53E3 ${ccPort} \u4E0D\u4E00\u81F4\uFF09`,
            `${rt.source} = ${rt.baseUrl} (local port ${rt.localPort}, differs from CC Switch port ${ccPort})`
          ),
          next: Lof("\u6838\u5BF9 CC Switch \u5B9E\u9645\u7AEF\u53E3\u540E\u5237\u65B0\u3002", "Check the actual CC Switch port, then refresh.")
        };
      else {
        const live = ccLive.codex;
        if (live && (live.mode !== "proxy" || live.attached === false))
          codexRouteSeg = {
            ...base,
            state: "unknown",
            evidence: Lof(
              `${rt.source} = ${rt.baseUrl}\uFF1B\u4F46 CC Switch live-state \u663E\u793A codex mode=${live.mode}${live.attached === false ? "\u3001attached=false" : ""}\uFF0C\u4E0E\u4EE3\u7406\u8DEF\u7531\u4E0D\u7B26\u3002`,
              `${rt.source} = ${rt.baseUrl}; but CC Switch live-state shows codex mode=${live.mode}${live.attached === false ? ", attached=false" : ""}, inconsistent with proxy routing.`
            ),
            next: Lof("\u5728 CC Switch \u4E2D\u4E3A Codex \u542F\u7528\u4EE3\u7406\u8DEF\u7531\u540E\u5237\u65B0\u3002", "Enable proxy routing for Codex in CC Switch, then refresh.")
          };
        else
          codexRouteSeg = {
            ...base,
            state: "configured",
            evidence: Lof(
              `${rt.source} = ${rt.baseUrl}\uFF08\u6307\u5411\u672C\u5730 CC Switch \u7AEF\u53E3 ${ccPort}\uFF09${live && live.mode === "proxy" ? "\uFF1Blive-state: codex mode=proxy" + (live.attached === true ? "\u3001attached=true" : "") : ""}`,
              `${rt.source} = ${rt.baseUrl} (points to local CC Switch port ${ccPort})${live && live.mode === "proxy" ? "; live-state: codex mode=proxy" + (live.attached === true ? ", attached=true" : "") : ""}`
            )
          };
      }
    }
  }
  const codexSegments = [
    interception("codex", checks.codex, now),
    runtimeSegment("runtime", Lof("Codex CLI", "Codex CLI"), tools.codex, env, now, {
      name: "codex",
      missingState: codexConfig.read.exists ? "unknown" : "missing",
      missingEvidence: codexConfig.read.exists ? Lof(
        "\u672A\u5728 PATH \u6216\u5E38\u89C1\u76EE\u5F55\u627E\u5230 codex \u53EF\u6267\u884C\u6587\u4EF6\uFF08\u53EF\u80FD\u7531 Orca \u5185\u7F6E\u63D0\u4F9B\uFF09\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u7248\u672C\u3002",
        "codex executable not found in PATH or common directories (it may be bundled with Orca); version unavailable."
      ) : Lof("\u672A\u627E\u5230 Codex CLI \u53EF\u6267\u884C\u6587\u4EF6\u3002", "Codex CLI executable was not found."),
      missingNext: Lof(
        "\u5982\u9700\u6838\u9A8C\u7248\u672C\uFF0C\u5C06 codex \u52A0\u5165 PATH \u540E\u5237\u65B0\uFF1B\u4E0D\u5F71\u54CD\u5176\u4F59\u914D\u7F6E\u6BB5\u3002",
        "To verify the version, put codex on PATH and refresh; other config segments are unaffected."
      )
    }),
    rtkCliSegment(now),
    ...codexHookSegments,
    codexRouteSeg,
    ccListenSegment("codex", now, Lof("CC Switch \u76D1\u542C\uFF08Codex \u8DEF\u7531\uFF09", "CC Switch listener (Codex route)"))
  ];
  guardActions(codexSegments, checks.codex);
  const codexReport = {
    id: "codex",
    name: "Codex",
    state: aggregate(codexSegments),
    version: tools.codex.version,
    bin: displayPath(env, tools.codex.path),
    configPath: displayPath(env, codexHooksPath),
    statusLine: statusLine(codexSegments),
    segments: codexSegments,
    checkedAt: now
  };
  const opencodeSegments = [interception("opencode", opencodeCtx, now)];
  {
    const rt = runtimeSegment("runtime", Lof("OpenCode CLI\uFF08v2\uFF09", "OpenCode CLI (v2)"), tools.opencode, env, now, {
      name: "opencode",
      missingNext: Lof("\u5B89\u88C5 OpenCode v2 \u5E76\u786E\u4FDD opencode \u5728 PATH \u4E2D\u3002", "Install OpenCode v2 and make sure opencode is on PATH.")
    });
    if (tools.opencode.semver && tools.opencode.semver.major < 2)
      opencodeSegments.push({
        ...rt,
        state: "outdated",
        evidence: Lof(
          `OpenCode ${tools.opencode.version}\uFF08\u68C0\u6D4B\u5230 v${tools.opencode.semver.major}\uFF0C\u76EE\u6807\u4E3A v2\uFF09\u3002`,
          `OpenCode ${tools.opencode.version} (detected v${tools.opencode.semver.major}; v2 is required).`
        ),
        next: Lof("\u5347\u7EA7\u5230 OpenCode v2 \u540E\u5237\u65B0\u3002", "Upgrade to OpenCode v2, then refresh.")
      });
    else opencodeSegments.push(rt);
    if (!tools.ecotokens.path)
      opencodeSegments.push({
        key: "ecotokensCli",
        title: Lof("ecotokens CLI", "ecotokens CLI"),
        state: "missing",
        evidence: Lof("\u672A\u627E\u5230 ecotokens \u53EF\u6267\u884C\u6587\u4EF6\u3002", "ecotokens executable was not found."),
        next: Lof("\u5B89\u88C5 ecotokens \u5E76\u786E\u4FDD\u5176\u5728 PATH \u4E2D\u3002", "Install ecotokens and make sure it is on PATH."),
        checkedAt: now
      });
    else if (!tools.ecotokens.semver)
      opencodeSegments.push({
        key: "ecotokensCli",
        title: Lof("ecotokens CLI", "ecotokens CLI"),
        state: "failed",
        evidence: Lof(
          `ecotokens --version \u65E0\u6CD5\u8BFB\u53D6\uFF1A${versionErrText(tools.ecotokens, "zh")}\u3002`,
          `ecotokens --version could not be read: ${versionErrText(tools.ecotokens, "en")}.`
        ),
        next: Lof("\u624B\u52A8\u8FD0\u884C ecotokens --version \u6838\u5BF9\u540E\u5237\u65B0\u3002", "Run ecotokens --version manually, then refresh."),
        checkedAt: now
      });
    else
      opencodeSegments.push({
        key: "ecotokensCli",
        title: Lof("ecotokens CLI", "ecotokens CLI"),
        state: "configured",
        evidence: Lof(
          `ecotokens ${tools.ecotokens.version} \xB7 ${displayPath(env, tools.ecotokens.path)}`,
          `ecotokens ${tools.ecotokens.version} \xB7 ${displayPath(env, tools.ecotokens.path)}`
        ),
        checkedAt: now
      });
    {
      const base = {
        key: "diagnostics",
        title: Lof("ecotokens \u539F\u751F\u8BCA\u65AD\uFF08doctor --json\uFF09", "ecotokens native diagnostics (doctor --json)"),
        state: "missing",
        evidence: Lof("", ""),
        checkedAt: now
      };
      if (!tools.ecotokens.path)
        opencodeSegments.push({
          ...base,
          evidence: Lof("\u672A\u627E\u5230 ecotokens\uFF0C\u65E0\u6CD5\u8FD0\u884C doctor --json\u3002", "ecotokens was not found; doctor --json cannot run."),
          next: Lof("\u5B89\u88C5 ecotokens \u540E\u5237\u65B0\u3002", "Install ecotokens, then refresh.")
        });
      else {
        const r = await exec(tools.ecotokens.path, ["doctor", "--json"], { timeoutMs: 6e3 });
        const parseDoctor = (text) => {
          try {
            return JSON.parse(text.trim());
          } catch {
            return null;
          }
        };
        const j = parseDoctor(r.stdout || "");
        if (r.error === "timeout")
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence: Lof("ecotokens doctor --json \u8D85\u65F6\uFF086000 ms\uFF09\u3002", "ecotokens doctor --json timed out after 6000 ms."),
            next: Lof("\u624B\u52A8\u8FD0\u884C ecotokens doctor --json \u6838\u5BF9\u540E\u5237\u65B0\u3002", "Run ecotokens doctor --json manually, then refresh.")
          });
        else if (!j || typeof j !== "object" || Array.isArray(j))
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence: r.error === "spawn" ? Lof("\u65E0\u6CD5\u6267\u884C ecotokens doctor\u3002", "Could not execute ecotokens doctor.") : r.code !== 0 ? Lof(`ecotokens doctor \u9000\u51FA\u7801 ${r.code ?? "\u672A\u77E5"}\uFF0C\u4E14\u8F93\u51FA\u4E0D\u662F\u6709\u6548 JSON\u3002`, `ecotokens doctor exited with code ${r.code ?? "unknown"} and output is not valid JSON.`) : Lof("ecotokens doctor --json \u8F93\u51FA\u4E0D\u662F\u6709\u6548 JSON\u3002", "ecotokens doctor --json output is not valid JSON."),
            next: Lof("\u624B\u52A8\u8FD0\u884C ecotokens doctor --json \u6838\u5BF9\u540E\u5237\u65B0\u3002", "Run ecotokens doctor --json manually, then refresh.")
          });
        else if (j.ok !== true) {
          const checks2 = Array.isArray(j.checks) ? j.checks : [];
          const bad = checks2.filter(
            (c) => c && typeof c === "object" && typeof c.status === "string" && !["ok", "warning"].includes(c.status)
          );
          const badNames = bad.map((c) => `${typeof c.name === "string" ? c.name : "check"}=${c.status}${typeof c.message === "string" ? " (" + firstLine(c.message, 80) + ")" : ""}`).slice(0, 4);
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence: Lof(
              `doctor ok=false${badNames.length ? `\uFF1B\u5931\u8D25\u9879\uFF1A${badNames.join("\uFF1B")}` : "\uFF1B\u672A\u5217\u51FA\u5177\u4F53\u5931\u8D25\u9879"}`,
              `doctor ok=false${badNames.length ? `; failing checks: ${badNames.join("; ")}` : "; no specific failing checks listed"}`
            ),
            next: Lof("\u6309 ecotokens doctor \u63D0\u793A\u4FEE\u590D\u540E\u5237\u65B0\u3002", "Fix what ecotokens doctor reports, then refresh.")
          });
        } else {
          const checks2 = Array.isArray(j.checks) ? j.checks : [];
          const okN = checks2.filter((c) => c?.status === "ok").length;
          const warnN = checks2.filter((c) => c?.status === "warning").length;
          const oc = checks2.find((c) => c && typeof c.name === "string" && /opencode/i.test(c.name));
          const ocText = oc ? `\uFF1BOpenCode setup: ${oc.status}${typeof oc.message === "string" ? " - " + firstLine(oc.message, 90) : ""}` : "\uFF1B\u672A\u5305\u542B OpenCode \u4E13\u9879\u68C0\u67E5";
          const ocTextEn = oc ? `; OpenCode setup: ${oc.status}${typeof oc.message === "string" ? " - " + firstLine(oc.message, 90) : ""}` : "; no OpenCode-specific check included";
          opencodeSegments.push({
            ...base,
            state: "configured",
            evidence: Lof(
              `doctor ok=true\uFF1Bok=${okN} \xB7 warning=${warnN}${ocText}`,
              `doctor ok=true; ok=${okN} \xB7 warning=${warnN}${ocTextEn}`
            ),
            ...warnN > 0 ? { next: Lof(`\u6709 ${warnN} \u9879 warning\uFF0C\u53EF\u624B\u52A8\u8FD0\u884C ecotokens doctor \u67E5\u770B\u8BE6\u60C5\u3002`, `${warnN} warning(s); run ecotokens doctor manually for details.`) } : {}
          });
        }
      }
    }
    {
      const base = {
        key: "authPlugin",
        title: Lof("WorkBuddy \u6388\u6743\u63D2\u4EF6", "WorkBuddy auth plugin"),
        state: "missing",
        evidence: Lof("", ""),
        checkedAt: now
      };
      const name = "@magpie-community/opencode-workbuddy-auth";
      const found = opencodeCtx.plugins.some((p) => /@magpie-community\/opencode-workbuddy-auth/.test(p) || /(?:^|\/)opencode-workbuddy-auth(?:$|@|\/)/.test(p));
      if (found)
        opencodeSegments.push({
          ...base,
          state: "configured",
          evidence: Lof(
            `opencode \u914D\u7F6E plugins \u5305\u542B ${name}\u3002`,
            `opencode config plugins includes ${name}.`
          )
        });
      else if (!opencodeCtx.configPathExists)
        opencodeSegments.push({
          ...base,
          evidence: Lof(
            "\u672A\u627E\u5230 opencode.json / opencode.jsonc\uFF0C\u65E0\u6CD5\u786E\u8BA4\u6388\u6743\u63D2\u4EF6\u3002",
            "opencode.json / opencode.jsonc was not found; auth plugin is unconfirmed."
          ),
          next: Lof(`\u5728 OpenCode \u914D\u7F6E\u7684 plugins \u4E2D\u6DFB\u52A0 ${name}\uFF08\u63D2\u4EF6\u4E0D\u81EA\u52A8\u6539\u914D\u7F6E\uFF09\u3002`, `Add ${name} to plugins in the OpenCode config (the plugin never edits config automatically).`)
        });
      else if (opencodeCtx.problem)
        opencodeSegments.push({
          ...base,
          state: "failed",
          evidence: Lof("\u65E0\u6CD5\u68C0\u67E5 " + opencodeCtx.problem, "Cannot inspect " + opencodeCtx.problem),
          next: Lof("\u5148\u624B\u52A8\u4FEE\u6B63 OpenCode \u914D\u7F6E\u540E\u5237\u65B0\u3002", "Fix the OpenCode config manually, then refresh.")
        });
      else
        opencodeSegments.push({
          ...base,
          evidence: Lof(
            `opencode \u914D\u7F6E plugins \u672A\u5305\u542B ${name}\u3002`,
            `opencode config plugins does not include ${name}.`
          ),
          next: Lof(`\u5728 OpenCode \u914D\u7F6E\u7684 plugins \u4E2D\u6DFB\u52A0 ${name}\uFF08\u63D2\u4EF6\u4E0D\u81EA\u52A8\u6539\u914D\u7F6E\uFF09\u3002`, `Add ${name} to plugins in the OpenCode config (the plugin never edits config automatically).`)
        });
    }
    {
      const base = {
        key: "authRecords",
        title: Lof("WorkBuddy \u6388\u6743\u8BB0\u5F55\uFF08opencode auth list\uFF09", "WorkBuddy auth records (opencode auth list)"),
        state: "missing",
        evidence: Lof("", ""),
        checkedAt: now
      };
      if (!tools.opencode.path)
        opencodeSegments.push({
          ...base,
          evidence: Lof("\u672A\u627E\u5230 opencode\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u6388\u6743\u8BB0\u5F55\u3002", "opencode was not found; auth records cannot be read."),
          next: Lof("\u5B89\u88C5 OpenCode \u5E76\u786E\u4FDD opencode \u5728 PATH \u4E2D\u3002", "Install OpenCode and make sure opencode is on PATH.")
        });
      else {
        const r = await exec(tools.opencode.path, ["auth", "list"], { timeoutMs: 5e3 });
        if (r.error === "timeout")
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence: Lof("opencode auth list \u8D85\u65F6\uFF085000 ms\uFF09\u3002", "opencode auth list timed out after 5000 ms."),
            next: Lof("\u624B\u52A8\u8FD0\u884C opencode auth list \u6838\u5BF9\u540E\u5237\u65B0\u3002", "Run opencode auth list manually, then refresh.")
          });
        else if (r.error === "spawn" || r.code !== 0)
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence: Lof(
              `opencode auth list \u6267\u884C\u5931\u8D25\uFF08${r.error === "spawn" ? "\u65E0\u6CD5\u6267\u884C" : "\u9000\u51FA\u7801 " + String(r.code)}\uFF09\u3002`,
              `opencode auth list failed (${r.error === "spawn" ? "could not execute" : "exit code " + String(r.code)}).`
            ),
            next: Lof("\u624B\u52A8\u8FD0\u884C opencode auth list \u6838\u5BF9\u540E\u5237\u65B0\u3002", "Run opencode auth list manually, then refresh.")
          });
        else {
          const text = r.stdout || "";
          const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          if (!lines.length)
            opencodeSegments.push({
              ...base,
              state: "unknown",
              evidence: Lof("opencode auth list \u8F93\u51FA\u4E3A\u7A7A\uFF0C\u65E0\u6CD5\u8BC6\u522B\u6388\u6743\u8BB0\u5F55\u3002", "opencode auth list output is empty; auth records could not be recognized."),
              next: Lof("\u624B\u52A8\u8FD0\u884C opencode auth list \u6838\u5BF9\u540E\u5237\u65B0\u3002", "Run opencode auth list manually, then refresh.")
            });
          else {
            const storedWb = lines.filter((l) => /workbuddy/i.test(l) && /\bstored\b/i.test(l)).length;
            const anyWb = lines.some((l) => /workbuddy/i.test(l));
            const anyStored = lines.some((l) => /\bstored\b/i.test(l));
            if (storedWb > 0)
              opencodeSegments.push({
                ...base,
                state: "configured",
                evidence: Lof(
                  `open stored \u4E2D\u5339\u914D WorkBuddy \u7684\u8BB0\u5F55\uFF1A${storedWb} \u6761\u3002\u4EC5\u7EDF\u8BA1\u5DF2\u5B58\u8BB0\u5F55\u6570\uFF0C\u4E0D\u63A8\u65AD\u6709\u6548\u8D26\u53F7\u3001\u989D\u5EA6\u3001\u7B7E\u5230\u6216\u8F6E\u8F6C\u3002`,
                  `Matching stored WorkBuddy records: ${storedWb}. Only the stored record count is shown; no account validity, quota, check-in or rotation is inferred.`
                )
              });
            else if (anyWb)
              opencodeSegments.push({
                ...base,
                state: "unknown",
                evidence: Lof(
                  "\u8F93\u51FA\u5305\u542B WorkBuddy \u5B57\u6837\uFF0C\u4F46\u6CA1\u6709\u53EF\u8BC6\u522B\u7684 stored \u8BB0\u5F55\u884C\uFF0C\u683C\u5F0F\u65E0\u6CD5\u786E\u8BA4\u3002",
                  "Output mentions WorkBuddy but has no recognizable stored record lines; format unconfirmed."
                ),
                next: Lof("\u624B\u52A8\u8FD0\u884C opencode auth list \u6838\u5BF9\u683C\u5F0F\u540E\u5237\u65B0\uFF1B\u63D2\u4EF6\u4E0D\u89E3\u6790\u51ED\u636E\u5185\u5BB9\u3002", "Run opencode auth list manually to check the format, then refresh; the plugin never parses credential contents.")
              });
            else if (anyStored)
              opencodeSegments.push({
                ...base,
                evidence: Lof(
                  "\u5339\u914D WorkBuddy \u7684\u5DF2\u5B58\u8BB0\u5F55\uFF1A0 \u6761\uFF08\u5B58\u5728\u5176\u4ED6 provider \u7684 stored \u8BB0\u5F55\uFF09\u3002",
                  "Matching stored WorkBuddy records: 0 (other providers have stored records)."
                ),
                next: Lof("\u5728 OpenCode \u4E2D\u5B8C\u6210 WorkBuddy \u6388\u6743\u540E\u5237\u65B0\u3002", "Authorize WorkBuddy in OpenCode, then refresh.")
              });
            else
              opencodeSegments.push({
                ...base,
                evidence: Lof(
                  "\u5339\u914D WorkBuddy \u7684\u5DF2\u5B58\u8BB0\u5F55\uFF1A0 \u6761\u3002",
                  "Matching stored WorkBuddy records: 0."
                ),
                next: Lof("\u5728 OpenCode \u4E2D\u5B8C\u6210 WorkBuddy \u6388\u6743\u540E\u5237\u65B0\u3002", "Authorize WorkBuddy in OpenCode, then refresh.")
              });
          }
        }
      }
    }
    if (tools.opencode.path && opencodeCtx.entries.some((e) => e.backend === "EcoTokens")) {
      const listBase = {
        key: "pluginLoad",
        title: Lof(
          "OpenCode \u63D2\u4EF6\u52A0\u8F7D\u72B6\u6001\uFF08opencode plugin list\uFF09",
          "OpenCode plugin load state (opencode plugin list)"
        ),
        state: "missing",
        evidence: Lof("", ""),
        checkedAt: now
      };
      const rl = await exec(tools.opencode.path, ["plugin", "list"], { timeoutMs: 8e3 });
      if (rl.error === "timeout")
        opencodeSegments.push({
          ...listBase,
          state: "unknown",
          evidence: Lof(
            "opencode plugin list \u8D85\u65F6\uFF088000 ms\uFF09\uFF0C\u65E0\u6CD5\u9A8C\u8BC1\u63D2\u4EF6\u662F\u5426\u88AB OpenCode \u52A0\u8F7D\u3002",
            "opencode plugin list timed out after 8000 ms; cannot verify that OpenCode loaded the plugin."
          ),
          next: Lof(
            "\u624B\u52A8\u8FD0\u884C opencode plugin list\uFF0C\u786E\u8BA4 ecotokens \u63D2\u4EF6\u7684 ID \u4E0D\u662F\u201C-\u201D\u3002",
            'Run opencode plugin list manually and confirm the ecotokens plugin ID is not "-".'
          )
        });
      else if (rl.error === "spawn" || rl.code !== 0)
        opencodeSegments.push({
          ...listBase,
          state: "unknown",
          evidence: Lof(
            `opencode plugin list \u6267\u884C\u5931\u8D25\uFF08${rl.error === "spawn" ? "\u65E0\u6CD5\u6267\u884C" : "\u9000\u51FA\u7801 " + String(rl.code)}\uFF09\uFF0C\u65E0\u6CD5\u9A8C\u8BC1\u63D2\u4EF6\u662F\u5426\u88AB OpenCode \u52A0\u8F7D\u3002`,
            `opencode plugin list failed (${rl.error === "spawn" ? "could not execute" : "exit code " + String(rl.code)}); cannot verify that OpenCode loaded the plugin.`
          ),
          next: Lof(
            "\u624B\u52A8\u8FD0\u884C opencode plugin list\uFF0C\u786E\u8BA4 ecotokens \u63D2\u4EF6\u7684 ID \u4E0D\u662F\u201C-\u201D\u3002",
            'Run opencode plugin list manually and confirm the ecotokens plugin ID is not "-".'
          )
        });
      else {
        const ecoRows = [];
        for (const line of (rl.stdout || "").split(/\r?\n/)) {
          const parts = line.trim().split(/\s+/);
          if (parts.length < 2 || parts[0] === "ID") continue;
          const source = parts.slice(2).join(" ");
          if (/ecotokens/i.test(source) || /ecotokens/i.test(parts[0]))
            ecoRows.push({ id: parts[0], version: parts[1], source });
        }
        const isShimRow = (row) => /(?:^|[\\/])ecotokens-plugin\.(?:ts|js)$/i.test(row.source.trim());
        const shimConfigured = opencodeCtx.entries.some(
          (e) => e.backend === "EcoTokens" && e.shim === true
        );
        const loadedRow = ecoRows.find((r) => r.id !== "-" && isShimRow(r)) ?? ecoRows.find((r) => r.id !== "-");
        const failedRows = ecoRows.filter((r) => r.id === "-");
        if (!ecoRows.length)
          opencodeSegments.push({
            ...listBase,
            state: "unknown",
            evidence: Lof(
              "opencode plugin list \u672A\u5217\u51FA ecotokens \u63D2\u4EF6\uFF0C\u65E0\u6CD5\u786E\u8BA4 OpenCode \u5DF2\u52A0\u8F7D\u5B83\u3002",
              "opencode plugin list does not list the ecotokens plugin; cannot confirm OpenCode loaded it."
            ),
            next: Lof(
              "\u8FD0\u884C ecotokens install --target opencode\uFF08\u82E5\u5F53\u524D OpenCode \u4ECD\u62D2\u7EDD V1 \u63D2\u4EF6\uFF0C\u6539\u7528 node ~/.config/opencode/bin/ecotokens-shim.mjs install\uFF09\uFF0C\u91CD\u542F OpenCode \u540E\u5237\u65B0\u3002",
              "Run ecotokens install --target opencode (or node ~/.config/opencode/bin/ecotokens-shim.mjs install if this OpenCode still rejects the V1 plugin), restart OpenCode, then refresh."
            )
          });
        else if (!loadedRow) {
          const failed = failedRows[0];
          const failedSource = failed.source ? displayPath(env, failed.source) : failed.version;
          opencodeSegments.push({
            ...listBase,
            state: "failed",
            evidence: Lof(
              `ecotokens \u63D2\u4EF6\u88AB OpenCode \u62D2\u7EDD\u52A0\u8F7D\uFF08opencode plugin list \u4E2D ID \u4E3A\u201C-\u201D${failedSource ? "\uFF0C\u6765\u6E90 " + failedSource : ""}\uFF09\u3002\u5E38\u89C1\u539F\u56E0\uFF1A\u63D2\u4EF6\u4ECD\u4F7F\u7528\u65E7\u7248 API\uFF08\u5177\u540D\u5BFC\u51FA\uFF09\uFF0C\u800C\u5F53\u524D OpenCode \u8981\u6C42 default \u5BFC\u51FA\u5E76\u5E26 id \u5B57\u6BB5\u3002`,
              `OpenCode refused to load the ecotokens plugin (opencode plugin list shows ID "-"${failedSource ? ", source " + failedSource : ""}). Common cause: the plugin still uses the old API (named export) while this OpenCode requires a default export with an id field.`
            ),
            next: Lof(
              "\u5347\u7EA7 ecotokens \u5230\u9002\u914D\u5F53\u524D OpenCode \u63D2\u4EF6 API \u7684\u7248\u672C\uFF0C\u91CD\u65B0\u8FD0\u884C ecotokens install --target opencode\uFF0C\u6216\u4F7F\u7528 V2 shim\uFF08node ~/.config/opencode/bin/ecotokens-shim.mjs install/sync\uFF09\uFF0C\u91CD\u542F\u6216\u91CD\u65B0\u52A0\u8F7D OpenCode \u540E\u5237\u65B0\u3002",
              "Upgrade ecotokens to a version matching this OpenCode plugin API, run ecotokens install --target opencode again, or install/sync the V2 shim (node ~/.config/opencode/bin/ecotokens-shim.mjs install/sync), then restart or reload OpenCode and refresh."
            )
          });
        } else {
          const loadedShim = isShimRow(loadedRow) || shimConfigured;
          const loadedSource = loadedRow.source ? displayPath(env, loadedRow.source) : "";
          const loadedDetail = (loadedRow.version ? " \xB7 " + loadedRow.version : "") + (loadedSource ? " \xB7 " + loadedSource : "");
          const staleZh = failedRows.length ? `\uFF1B\u53E6\u6709 ${failedRows.length} \u4E2A\u65E7 V1 \u63D2\u4EF6\u884C\u52A0\u8F7D\u5931\u8D25\uFF08ID \u4E3A\u201C-\u201D${failedRows[0].source ? "\uFF0C\u6765\u6E90 " + displayPath(env, failedRows[0].source) : ""}\uFF09\uFF0C\u8FD0\u884C ecotokens-shim.mjs sync \u53EF\u5F52\u4F4D` : "";
          const staleEn = failedRows.length ? `; ${failedRows.length} stale V1 plugin row(s) failed to load (ID "-"${failedRows[0].source ? ", source " + displayPath(env, failedRows[0].source) : ""}); run ecotokens-shim.mjs sync to move them back` : "";
          opencodeSegments.push({
            ...listBase,
            state: "configured",
            evidence: Lof(
              `ecotokens \u63D2\u4EF6\u5DF2\u7531 OpenCode \u52A0\u8F7D\uFF08ID: ${loadedRow.id}${loadedDetail}${loadedShim ? "\uFF0CV2 shim \u9002\u914D\u5C42" : ""}\uFF09${staleZh}\u3002`,
              `OpenCode loaded the ecotokens plugin (ID: ${loadedRow.id}${loadedDetail}${loadedShim ? ", V2 shim adapter" : ""})${staleEn}.`
            ),
            ...failedRows.length ? {
              next: Lof(
                "\u8FD0\u884C node ~/.config/opencode/bin/ecotokens-shim.mjs sync \u628A\u91CD\u88C5\u5199\u5165\u7684 ecotokens.ts \u5F52\u4F4D\uFF0C\u518D\u91CD\u65B0\u52A0\u8F7D OpenCode \u540E\u5237\u65B0\u3002",
                "Run node ~/.config/opencode/bin/ecotokens-shim.mjs sync to move the reinstalled ecotokens.ts back to the V1 location, reload OpenCode, then refresh."
              )
            } : {}
          });
        }
      }
    }
  }
  const opencodeReport = {
    id: "opencode",
    name: "OpenCode v2",
    state: aggregate(opencodeSegments),
    version: tools.opencode.version,
    bin: displayPath(env, tools.opencode.path),
    configPath: displayPath(env, opencodeCtx.path),
    statusLine: statusLine(opencodeSegments),
    segments: opencodeSegments,
    checkedAt: now
  };
  return {
    env,
    tools,
    net: net2,
    agents: [claudeReport, codexReport, opencodeReport],
    fingerprints,
    checkedAt: now
  };
}

// src/stats.ts
async function resetStats(env, id) {
  if (id === "all") {
    const results = await Promise.all([resetStats(env, "rtk"), resetStats(env, "ecotokens")]);
    return {
      ok: results.every((r) => r.ok),
      message: {
        zh: results.map((r) => r.message.zh).join(" "),
        en: results.map((r) => r.message.en).join(" ")
      }
    };
  }
  if (id !== "rtk" && id !== "ecotokens")
    return { ok: false, message: { zh: "\u672A\u77E5\u7EDF\u8BA1\u540E\u7AEF\u3002", en: "Unknown stats backend." } };
  const bin = findExecutable(env, id);
  if (!bin) return {
    ok: false,
    message: { zh: `\u672A\u627E\u5230 ${id} \u53EF\u6267\u884C\u6587\u4EF6\u3002`, en: `${id} executable not found.` }
  };
  const args = id === "rtk" ? ["gain", "--reset", "--yes"] : ["clear", "--all", "--yes"];
  const result = await exec(bin, args);
  if (result.ok) return {
    ok: true,
    message: { zh: `${id} \u7EDF\u8BA1\u5DF2\u6E05\u7A7A\u3002`, en: `Cleared ${id} stats.` }
  };
  const reason = firstLine(result.stderr.trim() || result.stdout.trim()) || (result.code !== null ? `exit ${result.code}` : result.signal || result.error);
  return {
    ok: false,
    message: { zh: `\u6E05\u7A7A ${id} \u7EDF\u8BA1\u5931\u8D25\uFF1A${reason}`, en: `Failed to clear ${id} stats: ${reason}` }
  };
}
var num = (v) => typeof v === "number" && Number.isFinite(v);
var nonNeg = (v) => num(v) && v >= 0;
var fmtInt = (n) => new Intl.NumberFormat("en-US").format(Math.round(n));
var pct = (n) => n.toFixed(2) + "%";
var RTK_RANGES = [
  { value: "all", label: { zh: "\u7D2F\u8BA1\uFF08\u539F\u751F summary\uFF09", en: "All-time (native summary)" } },
  { value: "daily", label: { zh: "\u6309\u65E5\uFF08-d\uFF09", en: "Daily (-d)" } },
  { value: "weekly", label: { zh: "\u6309\u5468\uFF08-w\uFF09", en: "Weekly (-w)" } },
  { value: "byPipeline", label: { zh: "\u6309\u7BA1\u9053\uFF08--by-pipeline\uFF09", en: "By pipeline (--by-pipeline)" } }
];
var ECO_RANGES = [
  { value: "today", label: { zh: "\u4ECA\u65E5\uFF08today\uFF09", en: "Today (today)" } },
  { value: "week", label: { zh: "\u672C\u5468\uFF08week\uFF09", en: "This week (week)" } },
  { value: "month", label: { zh: "\u672C\u6708\uFF08month\uFF09", en: "This month (month)" } },
  { value: "all", label: { zh: "\u7D2F\u8BA1\uFF08all\uFF09", en: "All-time (all)" } }
];
function baseColumn(id, title, tool, ranges, range, command, scope) {
  return {
    id,
    title,
    binary: tool.path,
    range,
    rangeOptions: ranges,
    command,
    scope,
    state: "unavailable",
    metrics: [],
    checkedAt: Date.now()
  };
}
function execFailure(state, reason, timeoutMs, tool, r) {
  if (r.error === "timeout")
    return {
      state: "timeout",
      reason: {
        zh: `${tool} \u6267\u884C\u8D85\u65F6\uFF08${timeoutMs} ms\uFF09`,
        en: `${tool} timed out after ${timeoutMs} ms`
      }
    };
  if (r.error === "spawn")
    return {
      state: "error",
      reason: {
        zh: `\u65E0\u6CD5\u6267\u884C ${tool}\uFF08spawn \u5931\u8D25\uFF09`,
        en: `Could not execute ${tool} (spawn failed)`
      }
    };
  const tail = firstLine(r.stderr, 140);
  return {
    state,
    reason: {
      zh: `${tool} \u9000\u51FA\u7801 ${r.code ?? "\u672A\u77E5"}${tail ? "\uFF1A" + tail : ""}`,
      en: `${tool} exited with code ${r.code ?? "unknown"}${tail ? ": " + tail : ""}`
    }
  };
}
function parseFailure(state, reason) {
  return { state, reason };
}
async function rtkStats(tool, rangeInput) {
  const range = RTK_RANGES.some((r2) => r2.value === rangeInput) ? rangeInput : "all";
  const args = range === "byPipeline" ? ["gain", "--by-pipeline", "--format", "json", "--text"] : [
    "gain",
    "--format",
    "json",
    "--text",
    ...range === "daily" ? ["-d"] : range === "weekly" ? ["-w"] : []
  ];
  const command = "rtk " + args.join(" ");
  const scope = range === "byPipeline" ? { zh: "\u539F\u751F --by-pipeline\uFF1B\u7A97\u53E3\u7531 window_days \u7ED9\u51FA\uFF08\u9ED8\u8BA4 30 \u5929\uFF09", en: "Native --by-pipeline; window given by window_days (default 30 days)" } : range === "daily" ? { zh: "\u539F\u751F\u7D2F\u8BA1 summary + \u6309\u65E5\u660E\u7EC6\uFF08-d\uFF09", en: "Native all-time summary + daily breakdown (-d)" } : range === "weekly" ? { zh: "\u539F\u751F\u7D2F\u8BA1 summary + \u6309\u5468\u660E\u7EC6\uFF08-w\uFF09", en: "Native all-time summary + weekly breakdown (-w)" } : { zh: "\u539F\u751F\u7D2F\u8BA1 summary\uFF08\u5168\u65F6\u6BB5\uFF09", en: "Native all-time summary (no range flag)" };
  const col = baseColumn("rtk", "RTK", tool, RTK_RANGES, range, command, scope);
  if (!tool.path) {
    col.state = "unavailable";
    col.reason = { zh: "\u672A\u627E\u5230 rtk \u53EF\u6267\u884C\u6587\u4EF6\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u539F\u751F\u7EDF\u8BA1\u3002", en: "rtk executable not found; native stats unavailable." };
    return col;
  }
  if (!tool.semver) {
    col.state = "unavailable";
    col.reason = { zh: "\u65E0\u6CD5\u8BFB\u53D6 rtk \u7248\u672C\uFF0C\u672A\u6267\u884C\u7EDF\u8BA1\u547D\u4EE4\u3002", en: "Could not read rtk version; stats command was not run." };
    return col;
  }
  const timeoutMs = 6500;
  const r = await exec(tool.path, args, { timeoutMs });
  if (!r.ok) {
    const f = execFailure("error", { zh: "", en: "" }, timeoutMs, "rtk gain", r);
    col.state = f.state;
    col.reason = f.reason;
    return col;
  }
  const text = r.stdout.trim();
  if (!text) {
    col.state = "empty";
    col.reason = { zh: "rtk gain \u672A\u8F93\u51FA\u4EFB\u4F55\u5185\u5BB9\u3002", en: "rtk gain produced no output." };
    return col;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const f = parseFailure("parse", {
      zh: "rtk gain \u8F93\u51FA\u4E0D\u662F\u6709\u6548 JSON\u3002",
      en: "rtk gain output is not valid JSON."
    });
    col.state = f.state;
    col.reason = f.reason;
    return col;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    col.state = "parse";
    col.reason = { zh: "rtk gain JSON \u7ED3\u6784\u4E0D\u662F\u5BF9\u8C61\u3002", en: "rtk gain JSON is not an object." };
    return col;
  }
  if (range === "byPipeline") {
    if (!nonNeg(parsed.window_days) || !Array.isArray(parsed.by_pipeline)) {
      col.state = "parse";
      col.reason = {
        zh: "rtk gain --by-pipeline \u7F3A\u5C11 window_days \u6216 by_pipeline \u6570\u7EC4\u3002",
        en: "rtk gain --by-pipeline is missing window_days or by_pipeline[]."
      };
      return col;
    }
    const rows = [];
    for (const row of parsed.by_pipeline) {
      if (!row || typeof row !== "object" || typeof row.name !== "string" || !nonNeg(row.calls) || !nonNeg(row.tokens_in) || !nonNeg(row.tokens_out) || !nonNeg(row.saved)) {
        col.state = "parse";
        col.reason = {
          zh: "by_pipeline \u884C\u7F3A\u5C11 name/calls/tokens_in/tokens_out/saved \u6570\u503C\u5B57\u6BB5\u3002",
          en: "A by_pipeline row is missing numeric name/calls/tokens_in/tokens_out/saved fields."
        };
        return col;
      }
      rows.push([
        row.name,
        fmtInt(row.calls),
        fmtInt(row.tokens_in),
        fmtInt(row.tokens_out),
        fmtInt(row.saved)
      ]);
    }
    if (!rows.length) {
      col.state = "empty";
      col.reason = {
        zh: `\u539F\u751F\u7A97\u53E3 ${parsed.window_days} \u5929\u5185\u6CA1\u6709\u7BA1\u9053\u8BB0\u5F55\u3002`,
        en: `No pipeline records in the native ${parsed.window_days}-day window.`
      };
      return col;
    }
    col.state = "ok";
    col.metrics = [
      { label: { zh: "\u539F\u751F\u7A97\u53E3", en: "Native window" }, value: `${parsed.window_days} \u5929 / days` }
    ];
    col.table = {
      title: { zh: "\u6309\u7BA1\u9053\uFF08\u539F\u751F by_pipeline\uFF09", en: "By pipeline (native by_pipeline)" },
      headers: [
        { zh: "\u7BA1\u9053", en: "Pipeline" },
        { zh: "\u8C03\u7528", en: "Calls" },
        { zh: "\u8F93\u5165 tokens", en: "Input tokens" },
        { zh: "\u8F93\u51FA tokens", en: "Output tokens" },
        { zh: "\u8282\u7701 tokens", en: "Saved tokens" }
      ],
      rows
    };
    col.raw = JSON.stringify(parsed, null, 2).slice(0, 8e3);
    return col;
  }
  const s = parsed.summary;
  if (!s || typeof s !== "object" || !nonNeg(s.total_commands) || !nonNeg(s.total_input) || !nonNeg(s.total_output) || !nonNeg(s.total_saved)) {
    col.state = "parse";
    col.reason = {
      zh: "rtk gain \u7F3A\u5C11 summary\uFF08total_commands/total_input/total_output/total_saved\uFF09\u3002",
      en: "rtk gain is missing summary (total_commands/total_input/total_output/total_saved)."
    };
    return col;
  }
  if (s.total_commands === 0) {
    col.state = "empty";
    col.reason = {
      zh: "\u539F\u751F\u7EDF\u8BA1\u4E3A 0 \u6761\u547D\u4EE4\u8BB0\u5F55\uFF08\u6CA1\u6709\u53EF\u5C55\u793A\u7684\u8282\u7701\uFF09\u3002",
      en: "Native stats contain 0 command records (no savings to show)."
    };
    return col;
  }
  col.state = "ok";
  col.metrics = [
    { label: { zh: "\u547D\u4EE4\u6570", en: "Commands" }, value: fmtInt(s.total_commands) },
    { label: { zh: "\u8F93\u5165 tokens", en: "Input tokens" }, value: fmtInt(s.total_input) },
    { label: { zh: "\u8F93\u51FA tokens", en: "Output tokens" }, value: fmtInt(s.total_output) },
    { label: { zh: "\u8282\u7701 tokens", en: "Saved tokens" }, value: fmtInt(s.total_saved) }
  ];
  if (num(s.avg_savings_pct))
    col.metrics.push({
      label: { zh: "\u5E73\u5747\u8282\u7701\u6BD4\u4F8B\uFF08\u539F\u751F\uFF09", en: "Avg savings % (native)" },
      value: pct(s.avg_savings_pct)
    });
  if (range === "daily" || range === "weekly") {
    const key = range === "daily" ? "daily" : "weekly";
    const arr = parsed[key];
    if (!Array.isArray(arr)) {
      col.state = "parse";
      col.reason = {
        zh: `rtk gain ${range === "daily" ? "-d" : "-w"} \u7F3A\u5C11 ${key} \u660E\u7EC6\u6570\u7EC4\u3002`,
        en: `rtk gain ${range === "daily" ? "-d" : "-w"} is missing the ${key}[] breakdown.`
      };
      col.metrics = [];
      return col;
    }
    const rows = [];
    for (const row of arr) {
      if (!row || typeof row !== "object" || !nonNeg(row.commands) || !nonNeg(row.input_tokens) || !nonNeg(row.output_tokens) || !nonNeg(row.saved_tokens) || !num(row.savings_pct)) {
        col.state = "parse";
        col.reason = {
          zh: `${key} \u660E\u7EC6\u884C\u7F3A\u5C11 commands/input_tokens/output_tokens/saved_tokens/savings_pct \u5B57\u6BB5\u3002`,
          en: `A ${key} row is missing commands/input_tokens/output_tokens/saved_tokens/savings_pct fields.`
        };
        col.metrics = [];
        return col;
      }
      if (range === "daily") {
        if (typeof row.date !== "string") {
          col.state = "parse";
          col.reason = { zh: "daily \u884C\u7F3A\u5C11 date\u3002", en: "A daily row is missing date." };
          col.metrics = [];
          return col;
        }
        rows.push([
          row.date,
          fmtInt(row.commands),
          fmtInt(row.input_tokens),
          fmtInt(row.output_tokens),
          fmtInt(row.saved_tokens),
          pct(row.savings_pct)
        ]);
      } else {
        if (typeof row.week_start !== "string" || typeof row.week_end !== "string") {
          col.state = "parse";
          col.reason = {
            zh: "weekly \u884C\u7F3A\u5C11 week_start/week_end\u3002",
            en: "A weekly row is missing week_start/week_end."
          };
          col.metrics = [];
          return col;
        }
        rows.push([
          `${row.week_start} ~ ${row.week_end}`,
          fmtInt(row.commands),
          fmtInt(row.input_tokens),
          fmtInt(row.output_tokens),
          fmtInt(row.saved_tokens),
          pct(row.savings_pct)
        ]);
      }
    }
    if (!rows.length) {
      col.state = "empty";
      col.reason = {
        zh: "\u539F\u751F\u7EDF\u8BA1 summary \u975E\u96F6\uFF0C\u4F46\u660E\u7EC6\u6570\u7EC4\u4E3A\u7A7A\u3002",
        en: "Native summary is non-zero but the breakdown array is empty."
      };
      col.metrics = [];
      return col;
    }
    col.table = {
      title: range === "daily" ? { zh: "\u6309\u65E5\uFF08\u539F\u751F daily\uFF09", en: "Daily (native daily)" } : { zh: "\u6309\u5468\uFF08\u539F\u751F weekly\uFF09", en: "Weekly (native weekly)" },
      headers: [
        { zh: range === "daily" ? "\u65E5\u671F" : "\u5468\u533A\u95F4", en: range === "daily" ? "Date" : "Week" },
        { zh: "\u547D\u4EE4", en: "Commands" },
        { zh: "\u8F93\u5165 tokens", en: "Input tokens" },
        { zh: "\u8F93\u51FA tokens", en: "Output tokens" },
        { zh: "\u8282\u7701 tokens", en: "Saved tokens" },
        { zh: "\u8282\u7701\u6BD4\u4F8B", en: "Savings %" }
      ],
      rows
    };
  }
  col.raw = JSON.stringify(parsed, null, 2).slice(0, 8e3);
  return col;
}
function familyRows(obj, max = 12) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const rows = [];
  for (const [name, v] of Object.entries(obj)) {
    if (!v || typeof v !== "object" || !nonNeg(v.count) || !nonNeg(v.tokens_before) || !nonNeg(v.tokens_after))
      continue;
    rows.push({
      label: name,
      count: v.count,
      before: v.tokens_before,
      after: v.tokens_after,
      pct: num(v.savings_pct) ? v.savings_pct : null
    });
  }
  rows.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return rows.slice(0, max).map((r) => [
    r.label,
    fmtInt(r.count),
    fmtInt(r.before),
    fmtInt(r.after),
    r.pct === null ? "\u2014" : pct(r.pct)
  ]);
}
async function ecoStats(tool, rangeInput) {
  const range = ECO_RANGES.some((r2) => r2.value === rangeInput) ? rangeInput : "all";
  const args = ["gain", "--json", "--period", range];
  const command = "ecotokens " + args.join(" ");
  const scope = {
    zh: `\u539F\u751F\u53E3\u5F84 --period ${range}\uFF1B\u6570\u503C\u76F4\u63A5\u6765\u81EA ecotokens\uFF0C\u4E0D\u4E0E RTK \u76F8\u52A0`,
    en: `Native --period ${range}; values come from ecotokens and are never summed with RTK`
  };
  const col = baseColumn("ecotokens", "ecotokens", tool, ECO_RANGES, range, command, scope);
  if (!tool.path) {
    col.state = "unavailable";
    col.reason = { zh: "\u672A\u627E\u5230 ecotokens \u53EF\u6267\u884C\u6587\u4EF6\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u539F\u751F\u7EDF\u8BA1\u3002", en: "ecotokens executable not found; native stats unavailable." };
    return col;
  }
  if (!tool.semver) {
    col.state = "unavailable";
    col.reason = { zh: "\u65E0\u6CD5\u8BFB\u53D6 ecotokens \u7248\u672C\uFF0C\u672A\u6267\u884C\u7EDF\u8BA1\u547D\u4EE4\u3002", en: "Could not read ecotokens version; stats command was not run." };
    return col;
  }
  const timeoutMs = 6500;
  const r = await exec(tool.path, args, { timeoutMs });
  if (!r.ok) {
    const f = execFailure("error", { zh: "", en: "" }, timeoutMs, "ecotokens gain", r);
    col.state = f.state;
    col.reason = f.reason;
    return col;
  }
  const text = r.stdout.trim();
  if (!text) {
    col.state = "empty";
    col.reason = { zh: "ecotokens gain \u672A\u8F93\u51FA\u4EFB\u4F55\u5185\u5BB9\u3002", en: "ecotokens gain produced no output." };
    return col;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    col.state = "parse";
    col.reason = { zh: "ecotokens gain \u8F93\u51FA\u4E0D\u662F\u6709\u6548 JSON\u3002", en: "ecotokens gain output is not valid JSON." };
    return col;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    col.state = "parse";
    col.reason = { zh: "ecotokens gain JSON \u7ED3\u6784\u4E0D\u662F\u5BF9\u8C61\u3002", en: "ecotokens gain JSON is not an object." };
    return col;
  }
  if (typeof parsed.period === "string" && parsed.period !== range) {
    col.state = "parse";
    col.reason = {
      zh: `\u8FD4\u56DE\u7684 period=${parsed.period} \u4E0E\u8BF7\u6C42\u7684 ${range} \u4E0D\u4E00\u81F4\u3002`,
      en: `Returned period=${parsed.period} does not match requested ${range}.`
    };
    return col;
  }
  if (!nonNeg(parsed.total_interceptions) || !nonNeg(parsed.total_tokens_before) || !nonNeg(parsed.total_tokens_after)) {
    col.state = "parse";
    col.reason = {
      zh: "ecotokens gain \u7F3A\u5C11 total_interceptions/total_tokens_before/total_tokens_after \u5B57\u6BB5\u3002",
      en: "ecotokens gain is missing total_interceptions/total_tokens_before/total_tokens_after."
    };
    return col;
  }
  if (parsed.total_interceptions === 0) {
    col.state = "empty";
    col.reason = {
      zh: `\u539F\u751F\u53E3\u5F84 ${range} \u5185\u4E3A 0 \u6B21\u62E6\u622A\uFF08\u6CA1\u6709\u53EF\u5C55\u793A\u7684\u8282\u7701\uFF09\u3002`,
      en: `Native ${range} scope has 0 interceptions (no savings to show).`
    };
    return col;
  }
  if (!num(parsed.total_savings_pct)) {
    col.state = "parse";
    col.reason = {
      zh: "ecotokens gain \u7F3A\u5C11 total_savings_pct \u6570\u503C\u5B57\u6BB5\u3002",
      en: "ecotokens gain is missing the numeric total_savings_pct field."
    };
    return col;
  }
  col.state = "ok";
  col.metrics = [
    { label: { zh: "\u62E6\u622A\u6B21\u6570", en: "Interceptions" }, value: fmtInt(parsed.total_interceptions) },
    { label: { zh: "\u538B\u7F29\u524D tokens", en: "Tokens before" }, value: fmtInt(parsed.total_tokens_before) },
    { label: { zh: "\u538B\u7F29\u540E tokens", en: "Tokens after" }, value: fmtInt(parsed.total_tokens_after) },
    { label: { zh: "\u8282\u7701\u6BD4\u4F8B\uFF08\u539F\u751F\uFF09", en: "Savings % (native)" }, value: pct(parsed.total_savings_pct) },
    {
      label: { zh: "\u9884\u8BA1\u8282\u7701\u8D39\u7528\uFF08\u539F\u751F\uFF09", en: "Cost avoided (native)" },
      value: num(parsed.cost_avoided_usd) ? "$" + parsed.cost_avoided_usd.toFixed(2) : parsed.cost_avoided_usd === null || parsed.cost_avoided_usd === void 0 ? "\u2014 (\u539F\u751F\u672A\u4F30\u7B97 / not estimated)" : "\u2014"
    }
  ];
  const family = familyRows(parsed.by_family);
  if (family.length) {
    col.table = {
      title: { zh: "\u6309\u7C7B\u578B\uFF08\u539F\u751F by_family\uFF09", en: "By family (native by_family)" },
      headers: [
        { zh: "\u7C7B\u578B", en: "Family" },
        { zh: "\u6B21\u6570", en: "Count" },
        { zh: "\u538B\u7F29\u524D", en: "Before" },
        { zh: "\u538B\u7F29\u540E", en: "After" },
        { zh: "\u8282\u7701\u6BD4\u4F8B", en: "Savings %" }
      ],
      rows: family
    };
  }
  const agent = familyRows(parsed.by_agent);
  if (agent.length) {
    col.extraTables = [
      {
        title: { zh: "\u6309\u667A\u80FD\u4F53\uFF08\u539F\u751F by_agent\uFF09", en: "By agent (native by_agent)" },
        headers: [
          { zh: "\u667A\u80FD\u4F53", en: "Agent" },
          { zh: "\u6B21\u6570", en: "Count" },
          { zh: "\u538B\u7F29\u524D", en: "Before" },
          { zh: "\u538B\u7F29\u540E", en: "After" },
          { zh: "\u8282\u7701\u6BD4\u4F8B", en: "Savings %" }
        ],
        rows: agent
      }
    ];
  }
  col.raw = JSON.stringify(parsed, null, 2).slice(0, 8e3);
  return col;
}
async function rtkCounter(tool) {
  if (!tool.path || !tool.semver)
    return {
      ok: false,
      reason: { zh: "RTK \u4E0D\u53EF\u7528\u6216\u7248\u672C\u672A\u77E5\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u539F\u751F\u8BA1\u6570\u3002", en: "RTK unavailable or version unknown; cannot read native counters." }
    };
  const r = await exec(tool.path, ["gain", "--format", "json", "--text"], { timeoutMs: 6500 });
  if (!r.ok) {
    const f = execFailure("error", { zh: "", en: "" }, 6500, "rtk gain", r);
    return { ok: false, reason: f.reason };
  }
  try {
    const p = JSON.parse(r.stdout.trim());
    const s = p?.summary;
    if (!nonNeg(s?.total_commands) || !nonNeg(s?.total_saved))
      return {
        ok: false,
        reason: { zh: "rtk gain JSON \u7F3A\u5C11 summary.total_commands/total_saved\u3002", en: "rtk gain JSON is missing summary.total_commands/total_saved." }
      };
    return { ok: true, commands: s.total_commands, saved: s.total_saved };
  } catch {
    return {
      ok: false,
      reason: { zh: "rtk gain \u8F93\u51FA\u4E0D\u662F\u6709\u6548 JSON\u3002", en: "rtk gain output is not valid JSON." }
    };
  }
}
async function ecoCounter(tool) {
  if (!tool.path || !tool.semver)
    return {
      ok: false,
      reason: { zh: "ecotokens \u4E0D\u53EF\u7528\u6216\u7248\u672C\u672A\u77E5\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u539F\u751F\u8BA1\u6570\u3002", en: "ecotokens unavailable or version unknown; cannot read native counters." }
    };
  const r = await exec(tool.path, ["gain", "--json", "--period", "today"], { timeoutMs: 6500 });
  if (!r.ok) {
    const f = execFailure("error", { zh: "", en: "" }, 6500, "ecotokens gain", r);
    return { ok: false, reason: f.reason };
  }
  try {
    const p = JSON.parse(r.stdout.trim());
    if (!nonNeg(p?.total_interceptions) || !nonNeg(p?.total_tokens_before) || !nonNeg(p?.total_tokens_after))
      return {
        ok: false,
        reason: {
          zh: "ecotokens gain JSON \u7F3A\u5C11 total_interceptions/total_tokens_before/total_tokens_after\u3002",
          en: "ecotokens gain JSON is missing total_interceptions/total_tokens_before/total_tokens_after."
        }
      };
    let opencode = null;
    const agents = p.by_agent;
    if (agents && typeof agents === "object" && !Array.isArray(agents)) {
      let sum = 0;
      let saw = false;
      for (const [k, v] of Object.entries(agents)) {
        if (/opencode/i.test(k) && nonNeg(v?.count)) {
          sum += v.count;
          saw = true;
        }
      }
      if (saw) opencode = sum;
    }
    return {
      ok: true,
      interceptions: p.total_interceptions,
      savedTokens: p.total_tokens_before - p.total_tokens_after,
      opencodeInterceptions: opencode
    };
  } catch {
    return {
      ok: false,
      reason: { zh: "ecotokens gain \u8F93\u51FA\u4E0D\u662F\u6709\u6548 JSON\u3002", en: "ecotokens gain output is not valid JSON." }
    };
  }
}

// src/verify.ts
var AGENTS = ["claude", "codex", "opencode"];
var NAMES = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode v2"
};
function isPlainObject2(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function blankAuto(note) {
  return {
    phase: "idle",
    pending: false,
    startedAt: 0,
    checkedAt: 0,
    note: note ?? {
      zh: "\u771F\u5B9E\u6539\u5199\u9A8C\u8BC1\u4E3A\u53EF\u9009\u9879\uFF0C\u4EC5\u5728\u4F60\u70B9\u51FB\u201C\u5F00\u59CB\u89C2\u5BDF\u201D\u540E\u8FD0\u884C\uFF1B\u89C2\u5BDF\u671F\u63D2\u4EF6\u8FD0\u884C\u671F\u95F4\u6BCF 30 \u79D2\u81EA\u52A8\u590D\u68C0\uFF0C\u4E5F\u53EF\u968F\u65F6\u624B\u52A8\u590D\u68C0\u6216\u53D6\u6D88\u3002",
      en: "Real-rewrite verification is optional and runs only after you press Start watching; while the plugin runs it re-checks every 30 seconds during observation, and you can re-check manually or cancel at any time."
    }
  };
}
function blankVerification() {
  return { auto: blankAuto() };
}
function normTier(v) {
  if (!isPlainObject2(v)) return void 0;
  if (!["ok", "failed", "unsupported"].includes(v.state)) return void 0;
  const detail = normL(v.detail);
  if (!detail) return void 0;
  const at = typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0;
  return { state: v.state, detail, at };
}
function normL(v) {
  if (!isPlainObject2(v)) return void 0;
  if (typeof v.zh !== "string" || typeof v.en !== "string") return void 0;
  return { zh: v.zh, en: v.en };
}
function normalizeStored(raw) {
  const out = {
    claude: blankVerification(),
    codex: blankVerification(),
    opencode: blankVerification()
  };
  if (!isPlainObject2(raw)) return out;
  for (const id of AGENTS) {
    const v = raw[id];
    if (!isPlainObject2(v)) continue;
    const self = normTier(v.self);
    const explicit = normTier(v.explicit);
    const a = v.auto;
    let auto = blankAuto();
    if (isPlainObject2(a)) {
      const phases = ["idle", "pending", "verified", "inconclusive", "failed"];
      const phase = phases.includes(a.phase) ? a.phase : "idle";
      const note = normL(a.note) ?? auto.note;
      auto = {
        phase,
        pending: a.pending === true,
        startedAt: typeof a.startedAt === "number" && Number.isFinite(a.startedAt) ? a.startedAt : 0,
        checkedAt: typeof a.checkedAt === "number" && Number.isFinite(a.checkedAt) ? a.checkedAt : 0,
        note,
        ...typeof a.delta === "string" ? { delta: a.delta } : {},
        ...typeof a.fp === "string" ? { fp: a.fp } : {}
      };
      if (isPlainObject2(a.baseline)) {
        const b = {};
        for (const k of ["commands", "saved", "interceptions", "savedTokens"]) {
          if (typeof a.baseline[k] === "number" && Number.isFinite(a.baseline[k])) b[k] = a.baseline[k];
        }
        if (a.baseline.opencode === null) b.opencode = null;
        else if (typeof a.baseline.opencode === "number" && Number.isFinite(a.baseline.opencode))
          b.opencode = a.baseline.opencode;
        auto.baseline = b;
      }
      if (isPlainObject2(a.baselineSessions)) {
        const s = {};
        for (const [k, val] of Object.entries(a.baselineSessions)) {
          if (Array.isArray(val)) s[k] = val.filter((x) => typeof x === "string");
        }
        auto.baselineSessions = s;
      }
    }
    out[id] = { ...self ? { self } : {}, ...explicit ? { explicit } : {}, auto };
  }
  return out;
}
function buildViews(detection, stored) {
  const out = {};
  for (const id of AGENTS) {
    const s = stored[id] ?? blankVerification();
    const report = detection.agents.find((a2) => a2.id === id);
    const baseState = report?.state ?? "failed";
    const fp = detection.fingerprints[id];
    let auto;
    const a = s.auto;
    if (a.phase === "verified") {
      if (a.fp !== fp || baseState !== "configured") {
        auto = {
          phase: "inconclusive",
          pending: false,
          startedAt: a.startedAt,
          checkedAt: a.checkedAt,
          note: {
            zh: "\u9A8C\u8BC1\u540E\u914D\u7F6E\u6216\u7248\u672C\u5DF2\u53D8\u5316\uFF0C\u6216\u94FE\u8DEF\u4E0D\u518D\u5B8C\u6574\u767B\u8BB0\uFF0C\u5DF2\u9A8C\u8BC1\u7ED3\u679C\u5DF2\u5931\u6548\uFF1B\u5982\u4ECD\u9700\u9A8C\u8BC1\uFF0C\u53EF\u91CD\u65B0\u8FD0\u884C\u771F\u5B9E\u6539\u5199\u9A8C\u8BC1\u3002",
            en: "Config/versions changed after verification, or the chain is no longer fully configured; the verified result is invalid. Run real-rewrite verification again if needed."
          }
        };
      } else {
        auto = {
          phase: "verified",
          pending: false,
          startedAt: a.startedAt,
          checkedAt: a.checkedAt,
          note: a.note,
          ...a.delta ? { delta: a.delta } : {}
        };
      }
    } else if (a.pending) {
      if (a.fp !== fp) {
        auto = {
          phase: "failed",
          pending: false,
          startedAt: a.startedAt,
          checkedAt: a.checkedAt,
          note: {
            zh: "\u914D\u7F6E\u6216\u7248\u672C\u5728\u9A8C\u8BC1\u671F\u95F4\u53D1\u751F\u53D8\u5316\uFF0C\u672C\u6B21\u9A8C\u8BC1\u5DF2\u4E2D\u6B62\uFF1B\u8BF7\u91CD\u65B0\u5F00\u59CB\u3002",
            en: "Config or versions changed during verification; this attempt was stopped. Start again."
          }
        };
      } else {
        auto = {
          phase: a.phase === "pending" ? "pending" : "inconclusive",
          pending: true,
          startedAt: a.startedAt,
          checkedAt: a.checkedAt,
          note: a.note,
          ...a.delta ? { delta: a.delta } : {}
        };
      }
    } else {
      auto = {
        phase: a.phase,
        pending: false,
        startedAt: a.startedAt,
        checkedAt: a.checkedAt,
        note: a.note,
        ...a.delta ? { delta: a.delta } : {}
      };
    }
    const tier = (t) => t ? { state: t.state, detail: t.detail, at: t.at } : void 0;
    out[id] = { ...s.self ? { self: tier(s.self) } : {}, ...s.explicit ? { explicit: tier(s.explicit) } : {}, auto };
  }
  return out;
}
function normalizeAgent(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.toLowerCase().trim();
  if (s === "claude" || s.startsWith("claude-") || s.startsWith("claude_")) return "claude";
  if (s === "codex" || s.startsWith("codex-")) return "codex";
  if (s === "opencode" || s.startsWith("opencode")) return "opencode";
  return null;
}
async function readSessions(list) {
  try {
    const res = await list();
    if (!isPlainObject2(res) || !Array.isArray(res.agents)) return { ok: false, code: "invalid_response" };
    const obs = [];
    for (const a of res.agents) {
      if (!isPlainObject2(a)) continue;
      obs.push({
        agent: normalizeAgent(a.agent),
        sessionId: typeof a.sessionId === "string" ? a.sessionId : "",
        state: typeof a.state === "string" ? a.state : "",
        stateStartedAt: typeof a.stateStartedAt === "number" && Number.isFinite(a.stateStartedAt) ? a.stateStartedAt : 0
      });
    }
    return { ok: true, obs };
  } catch (e) {
    return { ok: false, code: typeof e?.code === "string" ? e.code : "unavailable" };
  }
}
function sessionMap(obs) {
  const m = {};
  for (const o of obs) {
    if (!o.agent || !o.sessionId) continue;
    const arr = m[o.agent] ??= [];
    if (!arr.includes(o.sessionId)) arr.push(o.sessionId);
  }
  return m;
}
function isActive(o, baseline, startedAt) {
  if (!o.agent || !o.sessionId) return false;
  if (["working", "blocked", "waiting"].includes(o.state)) return true;
  if (o.state === "done") {
    const prior = baseline[o.agent] ?? [];
    if (!prior.includes(o.sessionId)) return true;
    if (o.stateStartedAt > 0 && o.stateStartedAt >= startedAt - 3e3) return true;
  }
  return false;
}
async function selfCheck(d, agent) {
  const now = Date.now();
  const parts = [];
  let ok = true;
  const push = (good, text2) => {
    if (!good) ok = false;
    parts.push(`${text2} ${good ? "\u2713" : "\u2717"}`);
  };
  if (agent === "opencode") {
    const t = d.tools.ecotokens;
    if (!t.path || !t.semver) push(false, "ecotokens CLI");
    else {
      push(true, `ecotokens ${t.version}`);
      const r = await exec(t.path, ["doctor", "--json"], { timeoutMs: 6e3 });
      if (r.error === "timeout") push(false, "doctor --json (timeout)");
      else {
        let doc = null;
        try {
          doc = JSON.parse(r.stdout.trim());
        } catch {
        }
        if (!isPlainObject2(doc)) push(false, "doctor --json");
        else push(doc.ok === true, `doctor ok=${doc.ok === true}`);
      }
    }
  } else {
    const s = rtkState(d.tools.rtk);
    push(s.state === "configured", s.state === "configured" ? `RTK ${d.tools.rtk.version}` : "RTK CLI");
    if (d.tools.rtk.path && d.tools.rtk.semver) {
      const r = await exec(d.tools.rtk.path, ["hook", agent, "--help"], { timeoutMs: 3e3 });
      push(r.ok, `rtk hook ${agent} --help`);
    } else push(false, `rtk hook ${agent} --help`);
    if (agent === "claude") push(d.net.proxyHealthy, `RTK Proxy :${d.net.proxyPort} /health`);
    push(d.net.ccTcp, `CC Switch :${d.net.ccPort} TCP`);
  }
  const text = parts.join(" \xB7 ");
  return { state: ok ? "ok" : "failed", detail: { zh: text, en: text }, at: now };
}
var SAMPLE_PAYLOAD = JSON.stringify({
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  permission_mode: "default",
  tool_input: { command: "git status" }
}) + "\n";
async function explicitCheck(d, agent) {
  const now = Date.now();
  if (agent === "opencode")
    return {
      state: "unsupported",
      detail: {
        zh: "\u4E0D\u9002\u7528\uFF1AOpenCode \u4F7F\u7528 ecotokens\uFF0C\u4E0D\u7ECF\u8FC7 RTK Hook\uFF1B\u5982\u9700\u7AEF\u5230\u7AEF\u9A8C\u8BC1\uFF0C\u53EF\u8FD0\u884C\u201C\u9A8C\u8BC1\u771F\u5B9E\u6539\u5199\uFF08\u53EF\u9009\uFF09\u201D\u3002",
        en: "Not applicable: OpenCode uses ecotokens, not RTK Hook; for end-to-end verification, use Verify real rewriting (optional)."
      },
      at: now
    };
  const t = d.tools.rtk;
  if (!t.path || !t.semver)
    return {
      state: "failed",
      detail: {
        zh: `RTK \u4E0D\u53EF\u7528\u6216\u7248\u672C\u672A\u77E5\uFF0C\u65E0\u6CD5\u663E\u5F0F\u8FD0\u884C rtk hook ${agent}\u3002`,
        en: `RTK unavailable or version unknown; cannot run rtk hook ${agent} explicitly.`
      },
      at: now
    };
  const r = await exec(t.path, ["hook", agent], { input: SAMPLE_PAYLOAD, timeoutMs: 4e3 });
  if (r.error === "timeout")
    return {
      state: "failed",
      detail: {
        zh: `rtk hook ${agent} \u8D85\u65F6\uFF084000 ms\uFF09\u3002`,
        en: `rtk hook ${agent} timed out after 4000 ms.`
      },
      at: now
    };
  if (r.error === "spawn")
    return {
      state: "failed",
      detail: {
        zh: `\u65E0\u6CD5\u6267\u884C rtk hook ${agent}\u3002`,
        en: `Could not execute rtk hook ${agent}.`
      },
      at: now
    };
  const out = (r.stdout || "").trim();
  let rewritten = "";
  try {
    const j = JSON.parse(out);
    const cand = j?.hookSpecificOutput?.updatedInput?.command ?? j?.overwrite?.CommandLine ?? j?.overwrite?.command ?? j?.updatedInput?.command ?? j?.command;
    if (typeof cand === "string") rewritten = cand;
  } catch {
    const m = out.match(/"command"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (m) {
      try {
        rewritten = JSON.parse('"' + m[1] + '"');
      } catch {
      }
    }
  }
  const matched = /(?:^|[\s'"\/])rtk['"]?\s+git\s+status(?:\s|$)/.test(rewritten);
  if (matched)
    return {
      state: "ok",
      detail: {
        zh: `rtk hook ${agent} \u663E\u5F0F\u6539\u5199\uFF1Agit status \u2192 ${rewritten.slice(0, 140)}`,
        en: `rtk hook ${agent} explicit rewrite: git status \u2192 ${rewritten.slice(0, 140)}`
      },
      at: now
    };
  const excerpt = firstLine(out, 120) || "\uFF08\u7A7A / empty\uFF09";
  return {
    state: "failed",
    detail: {
      zh: `rtk hook ${agent} \u672A\u4EA7\u751F\u9884\u671F\u6539\u5199\uFF08\u9000\u51FA\u7801 ${r.code ?? "\u672A\u77E5"}\uFF1B\u8F93\u51FA\uFF1A${excerpt}\uFF09\u3002`,
      en: `rtk hook ${agent} did not produce the expected rewrite (exit ${r.code ?? "unknown"}; output: ${excerpt}).`
    },
    at: now
  };
}
async function autoStart(d, agent, list) {
  const now = Date.now();
  const fp = d.fingerprints[agent];
  const report = d.agents.find((a) => a.id === agent);
  if (!report || report.state !== "configured")
    return {
      phase: "failed",
      pending: false,
      startedAt: now,
      checkedAt: now,
      fp,
      note: {
        zh: "\u8BE5\u667A\u80FD\u4F53\u7684\u94FE\u8DEF\u672A\u5168\u90E8\u5C31\u7EEA\uFF0C\u65E0\u6CD5\u5F00\u542F\u771F\u5B9E\u6539\u5199\u9A8C\u8BC1\uFF1B\u8BF7\u5148\u4FEE\u590D\u7F3A\u5931\u3001\u8FC7\u65E7\u3001\u672A\u77E5\u6216\u68C0\u6D4B\u5931\u8D25\u7684\u6BB5\u5E76\u91CD\u65B0\u68C0\u67E5\u3002",
        en: "This agent's chain is not fully ready, so real-rewrite verification cannot start. Fix missing, outdated, unknown or failed segments, refresh, then try again."
      }
    };
  const baseline = {};
  if (agent === "opencode") {
    const eco = await ecoCounter(d.tools.ecotokens);
    if (!eco.ok)
      return {
        phase: "failed",
        pending: false,
        startedAt: now,
        checkedAt: now,
        fp,
        note: {
          zh: `\u65E0\u6CD5\u8BFB\u53D6\u539F\u751F\u7EDF\u8BA1\u57FA\u7EBF\uFF1A${eco.reason.zh}`,
          en: `Could not read the native stats baseline: ${eco.reason.en}`
        }
      };
    baseline.interceptions = eco.interceptions;
    baseline.savedTokens = eco.savedTokens;
    baseline.opencode = eco.opencodeInterceptions;
  } else {
    const rtk = await rtkCounter(d.tools.rtk);
    if (!rtk.ok)
      return {
        phase: "failed",
        pending: false,
        startedAt: now,
        checkedAt: now,
        fp,
        note: {
          zh: `\u65E0\u6CD5\u8BFB\u53D6\u539F\u751F\u7EDF\u8BA1\u57FA\u7EBF\uFF1A${rtk.reason.zh}`,
          en: `Could not read the native stats baseline: ${rtk.reason.en}`
        }
      };
    baseline.commands = rtk.commands;
    baseline.saved = rtk.saved;
  }
  const sess = await readSessions(list);
  if (!sess.ok)
    return {
      phase: "failed",
      pending: false,
      startedAt: now,
      checkedAt: now,
      fp,
      note: {
        zh: `\u65E0\u6CD5\u8BFB\u53D6 Orca \u667A\u80FD\u4F53\u4F1A\u8BDD\uFF08agents.list\uFF1A${sess.code}\uFF09\uFF0C\u65E0\u6CD5\u5F00\u542F\u771F\u5B9E\u6539\u5199\u9A8C\u8BC1\u3002\u8BF7\u5148\u8BA9 Orca \u805A\u7126\u4E00\u4E2A\u5DE5\u4F5C\u533A\u540E\u91CD\u8BD5\u3002`,
        en: `Could not read Orca agent sessions (agents.list: ${sess.code}); real-rewrite verification cannot start. Focus a workspace in Orca and retry.`
      }
    };
  const baselineSessions = sessionMap(sess.obs);
  const guidance = agent === "opencode" ? {
    zh: "\u5DF2\u8BB0\u5F55 ecotokens \u4ECA\u65E5\u7EDF\u8BA1\u57FA\u7EBF\u3002\u8BF7\u53EA\u8FD0\u884C OpenCode v2 \u5E76\u6B63\u5E38\u4F7F\u7528\u5DE5\u5177\uFF08\u5982\u6267\u884C\u4E00\u6B21\u4F1A\u4EA7\u751F\u5DE5\u5177\u8F93\u51FA\u7684\u64CD\u4F5C\uFF09\uFF0C\u4FDD\u6301\u76EE\u6807\u5DE5\u4F5C\u533A\u4E3A\u7126\u70B9\uFF1B\u63D2\u4EF6\u8FD0\u884C\u671F\u95F4\u6BCF 30 \u79D2\u81EA\u52A8\u590D\u68C0\uFF0C\u6EE1\u8DB3\u6761\u4EF6\u81EA\u52A8\u5B8C\u6210\uFF0C\u4E5F\u53EF\u70B9\u51FB\u201C\u590D\u68C0\u201D\u624B\u52A8\u89E6\u53D1\u6216\u53D6\u6D88\u89C2\u5BDF\u3002\u671F\u95F4\u4E0D\u8981\u540C\u65F6\u8FD0\u884C\u5176\u4ED6\u53EF\u80FD\u4F7F\u7528 ecotokens \u7684\u667A\u80FD\u4F53\u3002",
    en: "Recorded the ecotokens today baseline. Run only OpenCode v2 and use tools normally (for example one operation that produces tool output), keeping its workspace focused; while the plugin runs it re-checks every 30 seconds during observation and completes automatically when conditions are met, or press Re-check manually or cancel. Do not run other agents that may use ecotokens in the meantime."
  } : {
    zh: `\u5DF2\u8BB0\u5F55 RTK \u539F\u751F\u7EDF\u8BA1\u57FA\u7EBF\u3002\u8BF7\u53EA\u8FD0\u884C ${NAMES[agent]} \u5E76\u6B63\u5E38\u4F7F\u7528\u5DE5\u5177\uFF08\u5982\u6267\u884C\u4E00\u6B21\u4F1A\u4EA7\u751F\u5DE5\u5177\u8C03\u7528\u7684\u64CD\u4F5C\uFF09\uFF0C\u4FDD\u6301\u76EE\u6807\u5DE5\u4F5C\u533A\u4E3A\u7126\u70B9\uFF1B\u63D2\u4EF6\u8FD0\u884C\u671F\u95F4\u6BCF 30 \u79D2\u81EA\u52A8\u590D\u68C0\uFF0C\u6EE1\u8DB3\u6761\u4EF6\u81EA\u52A8\u5B8C\u6210\uFF0C\u4E5F\u53EF\u70B9\u51FB\u201C\u590D\u68C0\u201D\u624B\u52A8\u89E6\u53D1\u6216\u53D6\u6D88\u89C2\u5BDF\u3002\u671F\u95F4\u4E0D\u8981\u540C\u65F6\u8FD0\u884C\u5176\u4ED6\u4F7F\u7528 RTK \u7684\u667A\u80FD\u4F53\u3002`,
    en: `Recorded the RTK native stats baseline. Run only ${NAMES[agent]} and use tools normally (for example one operation that makes a tool call), keeping its workspace focused; while the plugin runs it re-checks every 30 seconds during observation and completes automatically when conditions are met, or press Re-check manually or cancel. Do not run other agents that use RTK in the meantime.`
  };
  return {
    phase: "pending",
    pending: true,
    startedAt: now,
    checkedAt: now,
    fp,
    baseline,
    baselineSessions,
    note: guidance
  };
}
async function autoCheck(d, agent, auto, list) {
  const now = Date.now();
  if (!auto.pending || !auto.baseline) return auto;
  if (auto.fp !== d.fingerprints[agent])
    return {
      ...auto,
      phase: "failed",
      pending: false,
      checkedAt: now,
      note: {
        zh: "\u914D\u7F6E\u6216\u7248\u672C\u5728\u9A8C\u8BC1\u671F\u95F4\u53D1\u751F\u53D8\u5316\uFF0C\u5DF2\u4E2D\u6B62\u672C\u6B21\u9A8C\u8BC1\uFF1B\u8BF7\u91CD\u65B0\u5F00\u59CB\u3002",
        en: "Config or versions changed during verification; this attempt was stopped. Start again."
      }
    };
  const pre = d.agents.find((a) => a.id === agent);
  if (!pre || pre.state !== "configured")
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: "\u8BE5\u667A\u80FD\u4F53\u7684\u94FE\u8DEF\u5F53\u524D\u672A\u5168\u90E8\u5C31\u7EEA\uFF0C\u672C\u6B21\u590D\u68C0\u65E0\u6CD5\u9A8C\u8BC1\u771F\u5B9E\u6539\u5199\uFF1B\u8BF7\u5148\u4FEE\u590D\u672A\u5C31\u7EEA\u7684\u6BB5\u5E76\u91CD\u65B0\u68C0\u67E5\uFF0C\u4FEE\u590D\u540E\u89C2\u5BDF\u671F\u63D2\u4EF6\u4F1A\u7EE7\u7EED\u6BCF 30 \u79D2\u81EA\u52A8\u590D\u68C0\uFF0C\u4E5F\u53EF\u624B\u52A8\u590D\u68C0\u3002\u6B64\u63D0\u793A\u4EC5\u9488\u5BF9\u672C\u6B21\u53EF\u9009\u9A8C\u8BC1\u3002",
        en: "This agent's chain is not fully ready, so this check cannot verify real rewriting. Fix the not-ready segments and refresh; during observation the plugin will keep re-checking automatically every 30 seconds, or you can re-check manually. This notice concerns only this optional verification."
      }
    };
  const sess = await readSessions(list);
  if (!sess.ok)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `\u65E0\u6CD5\u8BFB\u53D6 Orca \u667A\u80FD\u4F53\u4F1A\u8BDD\uFF08agents.list\uFF1A${sess.code}\uFF09\uFF0C\u672C\u6B21\u9A8C\u8BC1\u8BC1\u636E\u4E0D\u8DB3\uFF0C\u6682\u4E0D\u80FD\u786E\u8BA4\uFF1B\u8FD9\u4E0D\u5F71\u54CD\u4E0A\u65B9\u914D\u7F6E\u72B6\u6001\u3002`,
        en: `Could not read Orca agent sessions (agents.list: ${sess.code}); this check has insufficient evidence and cannot confirm; the configured status above is unaffected.`
      }
    };
  const base = auto.baselineSessions ?? {};
  const targetActive = sess.obs.some((o) => o.agent === agent && isActive(o, base, auto.startedAt));
  const peers = agent === "opencode" ? ["claude", "codex"] : ["claude", "codex"].filter((x) => x !== agent);
  const others = peers.filter((p) => sess.obs.some((o) => o.agent === p && isActive(o, base, auto.startedAt)));
  if (agent === "opencode") {
    const c2 = await ecoCounter(d.tools.ecotokens);
    if (!c2.ok)
      return {
        ...auto,
        phase: "inconclusive",
        pending: true,
        checkedAt: now,
        note: {
          zh: `\u8BFB\u53D6 ecotokens \u7EDF\u8BA1\u5931\u8D25\uFF1A${c2.reason.zh}`,
          en: `Failed to read ecotokens stats: ${c2.reason.en}`
        }
      };
    const dInt = c2.interceptions - (auto.baseline.interceptions ?? 0);
    const dSave = c2.savedTokens - (auto.baseline.savedTokens ?? 0);
    if (dInt <= 0)
      return {
        ...auto,
        phase: "pending",
        pending: true,
        checkedAt: now,
        note: {
          zh: `\u5C1A\u672A\u89C2\u5BDF\u5230 ecotokens \u4ECA\u65E5\u62E6\u622A\u6570\u589E\u91CF\uFF08\u57FA\u7EBF ${auto.baseline.interceptions} \u2192 \u5F53\u524D ${c2.interceptions}\uFF09\u3002\u8BF7\u5728 OpenCode \u4E2D\u6267\u884C\u4E00\u6B21\u5DE5\u5177\u64CD\u4F5C\uFF1B\u89C2\u5BDF\u671F\u63D2\u4EF6\u4F1A\u6BCF 30 \u79D2\u81EA\u52A8\u590D\u68C0\uFF0C\u4E5F\u53EF\u624B\u52A8\u590D\u68C0\u3002`,
          en: `No ecotokens today interception increase yet (baseline ${auto.baseline.interceptions} \u2192 current ${c2.interceptions}). Perform a tool operation in OpenCode; during observation the plugin re-checks automatically every 30 seconds, or you can re-check manually.`
        }
      };
    if (dSave <= 0)
      return {
        ...auto,
        phase: "inconclusive",
        pending: true,
        checkedAt: now,
        note: {
          zh: `ecotokens \u62E6\u622A\u6570 +${dInt}\uFF0C\u4F46\u538B\u7F29 tokens \u6536\u76CA\u672A\u589E\u52A0\uFF08before\u2212after \u5DEE\u503C\u589E\u91CF ${dSave}\uFF09\uFF1B\u672C\u6B21\u9A8C\u8BC1\u8BC1\u636E\u4E0D\u8DB3\uFF0C\u4E0D\u5F71\u54CD\u4E0A\u65B9\u914D\u7F6E\u72B6\u6001\u3002`,
          en: `ecotokens interceptions +${dInt}, but compressed token savings did not grow (before\u2212after delta ${dSave}); this check has insufficient evidence and does not affect the configured status above.`
        }
      };
    if (!targetActive)
      return {
        ...auto,
        phase: "inconclusive",
        pending: true,
        checkedAt: now,
        note: {
          zh: `\u7EDF\u8BA1\u6709\u589E\u957F\uFF08\u62E6\u622A +${dInt}\u3001\u8282\u7701 tokens +${dSave}\uFF09\uFF0C\u4F46 agents.list \u672A\u663E\u793A OpenCode \u4F1A\u8BDD\u6D3B\u52A8\uFF0C\u65E0\u6CD5\u5173\u8054\u771F\u5B9E\u64CD\u4F5C\u3002\u8BF7\u5728 OpenCode \u5DE5\u4F5C\u533A\u4E2D\u6267\u884C\u64CD\u4F5C\u5E76\u4FDD\u6301\u8BE5\u5DE5\u4F5C\u533A\u4E3A\u7126\u70B9\u3002`,
          en: `Stats grew (interceptions +${dInt}, saved tokens +${dSave}), but agents.list shows no active OpenCode session; cannot correlate a real operation. Run the operation in an OpenCode workspace and keep it focused.`
        }
      };
    const specific = auto.baseline.opencode !== null && auto.baseline.opencode !== void 0 && c2.opencodeInterceptions !== null ? c2.opencodeInterceptions - auto.baseline.opencode : null;
    if (specific !== null) {
      if (specific <= 0)
        return {
          ...auto,
          phase: "inconclusive",
          pending: true,
          checkedAt: now,
          note: {
            zh: `ecotokens by_agent \u4E2D OpenCode \u8BA1\u6570\u672A\u589E\u957F\uFF08+${specific}\uFF09\uFF1B\u603B\u589E\u91CF\u53EF\u80FD\u6765\u81EA\u5176\u4ED6\u667A\u80FD\u4F53\uFF0C\u65E0\u6CD5\u5F52\u56E0\u5230 OpenCode\u3002`,
            en: `The OpenCode count in ecotokens by_agent did not grow (+${specific}); the total increase may come from other agents and cannot be attributed to OpenCode.`
          }
        };
    } else if (others.length) {
      return {
        ...auto,
        phase: "inconclusive",
        pending: true,
        checkedAt: now,
        note: {
          zh: `\u7EDF\u8BA1\u589E\u957F\u671F\u95F4\u68C0\u6D4B\u5230\u5176\u4ED6\u53EF\u80FD\u4F7F\u7528 ecotokens \u7684\u667A\u80FD\u4F53\u6D3B\u52A8\uFF08${others.join(", ")}\uFF09\uFF0C\u4E14\u8F93\u51FA\u4E0D\u63D0\u4F9B\u6309 OpenCode \u5F52\u56E0\u7684\u8BA1\u6570\uFF1B\u8BF7\u53EA\u8FD0\u884C OpenCode\uFF0C\u89C2\u5BDF\u671F\u63D2\u4EF6\u4F1A\u7EE7\u7EED\u6BCF 30 \u79D2\u81EA\u52A8\u590D\u68C0\uFF0C\u4E5F\u53EF\u624B\u52A8\u590D\u68C0\u3002`,
          en: `Other agents that may use ecotokens were active during the increase (${others.join(", ")}), and the output has no OpenCode-specific count; run only OpenCode, and the plugin will keep re-checking automatically every 30 seconds during observation or you can re-check manually.`
        }
      };
    }
    const delta2 = `+${dInt} \u62E6\u622A / interceptions \xB7 +${dSave} tokens`;
    return {
      ...auto,
      phase: "verified",
      pending: false,
      checkedAt: now,
      delta: delta2,
      note: {
        zh: `\u5DF2\u5173\u8054 OpenCode \u4F1A\u8BDD\u6D3B\u52A8\u4E0E ecotokens \u4ECA\u65E5\u539F\u751F\u7EDF\u8BA1\u589E\u957F\uFF08\u62E6\u622A +${dInt}\u3001\u538B\u7F29 tokens +${dSave}\uFF09\u3002\u4EC5\u4EE3\u8868\u672C\u6B21\u89C2\u5BDF\u7A97\u53E3\u5185\u7684\u7AEF\u5230\u7AEF\u7ED3\u679C\u3002`,
        en: `Correlated OpenCode session activity with ecotokens today native growth (interceptions +${dInt}, compressed tokens +${dSave}) for this observation window.`
      }
    };
  }
  const c = await rtkCounter(d.tools.rtk);
  if (!c.ok)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `\u8BFB\u53D6 RTK \u7EDF\u8BA1\u5931\u8D25\uFF1A${c.reason.zh}`,
        en: `Failed to read RTK stats: ${c.reason.en}`
      }
    };
  const dCmd = c.commands - (auto.baseline.commands ?? 0);
  const dTok = c.saved - (auto.baseline.saved ?? 0);
  const name = NAMES[agent];
  if (dCmd <= 0)
    return {
      ...auto,
      phase: "pending",
      pending: true,
      checkedAt: now,
      note: {
        zh: `\u5C1A\u672A\u89C2\u5BDF\u5230 RTK \u547D\u4EE4\u6570\u589E\u91CF\uFF08\u57FA\u7EBF ${auto.baseline.commands} \u2192 \u5F53\u524D ${c.commands}\uFF09\u3002\u8BF7\u5728 ${name} \u4E2D\u6267\u884C\u4E00\u6B21\u5DE5\u5177\u8C03\u7528\uFF1B\u89C2\u5BDF\u671F\u63D2\u4EF6\u4F1A\u6BCF 30 \u79D2\u81EA\u52A8\u590D\u68C0\uFF0C\u4E5F\u53EF\u624B\u52A8\u590D\u68C0\u3002`,
        en: `No RTK command-count increase yet (baseline ${auto.baseline.commands} \u2192 current ${c.commands}). Make a tool call in ${name}; during observation the plugin re-checks automatically every 30 seconds, or you can re-check manually.`
      }
    };
  if (dTok <= 0)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `RTK \u547D\u4EE4\u6570 +${dCmd}\uFF0C\u4F46\u8282\u7701 tokens \u672A\u589E\u52A0\uFF08+${dTok}\uFF09\uFF1B\u672C\u6B21\u9A8C\u8BC1\u8BC1\u636E\u4E0D\u8DB3\uFF0C\u4E0D\u5F71\u54CD\u4E0A\u65B9\u914D\u7F6E\u72B6\u6001\u3002`,
        en: `RTK commands +${dCmd}, but saved tokens did not grow (+${dTok}); this check has insufficient evidence and does not affect the configured status above.`
      }
    };
  if (!targetActive)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `RTK \u7EDF\u8BA1\u6709\u589E\u957F\uFF08\u547D\u4EE4 +${dCmd}\u3001\u8282\u7701 tokens +${dTok}\uFF09\uFF0C\u4F46 agents.list \u672A\u663E\u793A ${name} \u4F1A\u8BDD\u6D3B\u52A8\uFF0C\u65E0\u6CD5\u5173\u8054\u771F\u5B9E\u64CD\u4F5C\u3002\u8BF7\u5728 ${name} \u5DE5\u4F5C\u533A\u4E2D\u6267\u884C\u64CD\u4F5C\u5E76\u4FDD\u6301\u8BE5\u5DE5\u4F5C\u533A\u4E3A\u7126\u70B9\u3002`,
        en: `RTK stats grew (commands +${dCmd}, saved tokens +${dTok}), but agents.list shows no ${name} session activity; cannot correlate a real operation. Run it in a focused ${name} workspace.`
      }
    };
  if (others.length)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `\u7EDF\u8BA1\u589E\u957F\u671F\u95F4\u540C\u65F6\u68C0\u6D4B\u5230\u5176\u4ED6\u4F7F\u7528 RTK \u7684\u667A\u80FD\u4F53\u6D3B\u52A8\uFF08${others.join(", ")}\uFF09\uFF0C\u65E0\u6CD5\u628A\u589E\u91CF\u5F52\u56E0\u5230 ${name}\uFF1B\u8BF7\u53EA\u8FD0\u884C ${name}\uFF0C\u89C2\u5BDF\u671F\u63D2\u4EF6\u4F1A\u7EE7\u7EED\u6BCF 30 \u79D2\u81EA\u52A8\u590D\u68C0\uFF0C\u4E5F\u53EF\u624B\u52A8\u590D\u68C0\u3002`,
        en: `Other RTK-using agents were active during the increase (${others.join(", ")}); the increase cannot be attributed to ${name}. Run only ${name}, and the plugin will keep re-checking automatically every 30 seconds during observation or you can re-check manually.`
      }
    };
  const delta = `+${dCmd} cmd \xB7 +${dTok} tokens`;
  return {
    ...auto,
    phase: "verified",
    pending: false,
    checkedAt: now,
    delta,
    note: {
      zh: `\u5DF2\u5173\u8054 ${name} \u4F1A\u8BDD\u6D3B\u52A8\u4E0E RTK \u539F\u751F\u7EDF\u8BA1\u589E\u957F\uFF08\u547D\u4EE4 +${dCmd}\u3001\u8282\u7701 tokens +${dTok}\uFF09\u3002\u4EC5\u4EE3\u8868\u672C\u6B21\u89C2\u5BDF\u7A97\u53E3\u5185\u7684\u7AEF\u5230\u7AEF\u7ED3\u679C\u3002`,
      en: `Correlated ${name} session activity with RTK native growth (commands +${dCmd}, saved tokens +${dTok}) for this observation window.`
    }
  };
}

// src/worker.ts
var VERSION = "1.0.0";
var AUTO_POLL_MS = 3e4;
var PREFS_KEY = "prefs-v1";
var BACKUPS_KEY = "backups-v1";
var VERIFY_KEY = "verifications-v1";
var AGENT_IDS = ["claude", "codex", "opencode"];
function isPlainObject3(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function validRtkRange(v) {
  return typeof v === "string" && RTK_RANGES.some((r) => r.value === v) ? v : "all";
}
function validEcoRange(v) {
  return typeof v === "string" && ECO_RANGES.some((r) => r.value === v) ? v : "all";
}
function loadPrefs(raw) {
  const p = { lang: "auto", rtkRange: "all", ecoRange: "all" };
  if (isPlainObject3(raw)) {
    if (raw.lang === "auto" || raw.lang === "zh" || raw.lang === "en") p.lang = raw.lang;
    p.rtkRange = validRtkRange(raw.rtkRange);
    p.ecoRange = validEcoRange(raw.ecoRange);
  }
  return p;
}
function loadBackups(raw) {
  const out = {};
  if (!isPlainObject3(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!isPlainObject3(v)) continue;
    if (typeof v.kind !== "string" || typeof v.key !== "string" || typeof v.path !== "string" || typeof v.beforeHash !== "string" || typeof v.afterHash !== "string" || typeof v.at !== "number" || !isPlainObject3(v.label) || typeof v.label.zh !== "string" || typeof v.label.en !== "string" || typeof v.hadFile !== "boolean")
      continue;
    if (v.kind === "hooks") {
      if (typeof v.eventName !== "string" || typeof v.hadSection !== "boolean") continue;
      out[k] = v;
    } else if (v.kind === "baseUrl") {
      if (v.previous !== null && typeof v.previous !== "string") continue;
      if (typeof v.hadEnv !== "boolean" || typeof v.hadKey !== "boolean") continue;
      out[k] = v;
    }
  }
  return out;
}
function unavailableColumn(id) {
  return {
    id,
    title: id === "rtk" ? "RTK" : "ecotokens",
    binary: "",
    range: "all",
    rangeOptions: id === "rtk" ? RTK_RANGES : ECO_RANGES,
    command: "",
    scope: { zh: "\u672A\u6267\u884C", en: "Not run" },
    state: "unavailable",
    reason: {
      zh: "\u68C0\u6D4B\u670D\u52A1\u672A\u80FD\u5B8C\u6210\u521D\u59CB\u5316\uFF0C\u672A\u8BFB\u53D6\u539F\u751F\u7EDF\u8BA1\u3002",
      en: "Detection did not initialize; native stats were not read."
    },
    metrics: [],
    checkedAt: Date.now()
  };
}
function fallbackSnapshot() {
  const now = Date.now();
  const agents = AGENT_IDS.map((id) => ({
    id,
    name: id === "claude" ? "Claude Code" : id === "codex" ? "Codex" : "OpenCode v2",
    state: "failed",
    version: "",
    bin: "",
    configPath: "",
    statusLine: { zh: "\u68C0\u6D4B\u5931\u8D25", en: "Detection failed" },
    segments: [
      {
        key: "detection",
        title: { zh: "\u68C0\u6D4B", en: "Detection" },
        state: "failed",
        evidence: {
          zh: "\u68C0\u6D4B\u8FC7\u7A0B\u629B\u51FA\u5F02\u5E38\uFF0C\u8BF7\u91CD\u65B0\u5237\u65B0\u6216\u67E5\u770B Orca \u63D2\u4EF6\u65E5\u5FD7\u3002",
          en: "Detection threw; refresh again or check the Orca plugin logs."
        },
        next: { zh: "\u70B9\u51FB\u5237\u65B0\u91CD\u8BD5\u3002", en: "Press refresh to retry." },
        checkedAt: now
      }
    ],
    checkedAt: now
  }));
  const views = buildViews(
    {
      env: resolveEnv(),
      tools: {},
      net: {},
      agents: [],
      fingerprints: { claude: "", codex: "", opencode: "" },
      checkedAt: now
    },
    normalizeStored(void 0)
  );
  return {
    pluginVersion: VERSION,
    checkedAt: now,
    lang: "auto",
    agents,
    stats: { rtk: unavailableColumn("rtk"), ecotokens: unavailableColumn("ecotokens") },
    verification: views,
    backups: [],
    watch: { events: ["agent.status.changed", "workspace.changed"] }
  };
}
function activate(orca) {
  let closed = false;
  let lifecycle = 0;
  let timer;
  let autoTimer;
  let autoEpoch = 0;
  let autoBusy = false;
  let pendingPlan;
  let prefs = { lang: "auto", rtkRange: "all", ecoRange: "all" };
  let backups = {};
  let stored = {
    claude: blankVerification(),
    codex: blankVerification(),
    opencode: blankVerification()
  };
  const disposers = [];
  const ready = (async () => {
    try {
      const [p, b, v] = await Promise.all([
        orca.storage.get(PREFS_KEY),
        orca.storage.get(BACKUPS_KEY),
        orca.storage.get(VERIFY_KEY)
      ]);
      if (closed) return;
      prefs = loadPrefs(p);
      backups = loadBackups(b);
      stored = normalizeStored(v);
    } catch {
    }
  })();
  function pendingAutoTargets() {
    return AGENT_IDS.flatMap((id) => {
      const auto = stored[id]?.auto;
      return auto && auto.pending ? [{ id, round: auto }] : [];
    });
  }
  function stopAutoTimer() {
    autoEpoch++;
    if (autoTimer !== void 0) {
      clearTimeout(autoTimer);
      autoTimer = void 0;
    }
  }
  function syncAutoTimer() {
    if (closed) return;
    if (pendingAutoTargets().length === 0) {
      stopAutoTimer();
      return;
    }
    if (autoTimer !== void 0) return;
    const epoch = ++autoEpoch;
    autoTimer = setTimeout(() => {
      if (closed || epoch !== autoEpoch) return;
      autoTimer = void 0;
      if (pendingAutoTargets().length === 0) return;
      syncAutoTimer();
      if (closed || autoBusy) return;
      const targets = pendingAutoTargets();
      if (!targets.length) return;
      autoBusy = true;
      const generation = lifecycle;
      const settle = () => {
        autoBusy = false;
        if (!closed && generation === lifecycle) syncAutoTimer();
      };
      void enqueue({ op: "scan" }, { fresh: true, autoPoll: { generation, targets } }).then(
        () => settle(),
        (e) => {
          if (!closed && generation === lifecycle) {
            try {
              orca.log("tokenpilot: auto-poll error: " + String(e?.message ?? e).slice(0, 300));
            } catch {
            }
          }
          settle();
        }
      );
    }, AUTO_POLL_MS);
  }
  void ready.then(
    () => syncAutoTimer(),
    () => syncAutoTimer()
  );
  async function savePrefs() {
    try {
      await orca.storage.set(PREFS_KEY, prefs);
    } catch {
    }
  }
  async function saveBackups() {
    try {
      await orca.storage.set(BACKUPS_KEY, backups);
    } catch {
    }
  }
  async function saveVerifications() {
    try {
      await orca.storage.set(VERIFY_KEY, stored);
    } catch {
    }
  }
  const listAgents = () => orca.host.call("agents.list", {});
  async function handleVerify(id, kind, detection) {
    const s = stored[id] ?? (stored[id] = blankVerification());
    if (kind === "self") {
      const r = await selfCheck(detection, id);
      s.self = r;
      await saveVerifications();
      return { zh: "\u540E\u7AEF\u81EA\u68C0\u5DF2\u5B8C\u6210\u3002", en: "Backend self-check finished." };
    }
    if (kind === "explicit") {
      const r = await explicitCheck(detection, id);
      s.explicit = r;
      await saveVerifications();
      return { zh: "\u663E\u5F0F\u8FD0\u884C\u5DF2\u5B8C\u6210\u3002", en: "Explicit run finished." };
    }
    if (kind === "start") {
      s.auto = await autoStart(detection, id, listAgents);
      await saveVerifications();
      return;
    }
    if (kind === "check") {
      s.auto = await autoCheck(detection, id, s.auto, listAgents);
      await saveVerifications();
      return;
    }
    s.auto = blankAuto();
    await saveVerifications();
    return { zh: "\u5DF2\u53D6\u6D88\u81EA\u52A8\u6539\u5199\u9A8C\u8BC1\u3002", en: "Auto-rewrite verification cancelled." };
  }
  async function execute(req, opts = {}) {
    await ready;
    const autoPoll = opts.autoPoll;
    const autoActive = () => !closed && !!autoPoll && autoPoll.generation === lifecycle;
    if (autoPoll && !autoActive()) return { data: fallbackSnapshot() };
    const fresh = opts.fresh ?? true;
    const env = resolveEnv();
    let detection = null;
    let error;
    let errorDetail;
    let preview;
    let message;
    let autoCandidates = [];
    const autoResults = [];
    if (autoPoll) {
      autoCandidates = autoPoll.targets.filter(
        (t) => stored[t.id]?.auto === t.round && t.round.pending
      );
      if (!autoCandidates.length) return { data: fallbackSnapshot() };
    }
    try {
      detection = await detectAll(env, backups, { fresh });
    } catch (e) {
      try {
        orca.log("tokenpilot: detection error: " + String(e?.message ?? e).slice(0, 300));
      } catch {
      }
      const snap = fallbackSnapshot();
      snap.lang = prefs.lang;
      return { data: JSON.parse(JSON.stringify(snap)), error: "worker" };
    }
    if (autoPoll && !autoActive()) return { data: fallbackSnapshot() };
    try {
      if (autoPoll) {
        for (const cand of autoCandidates) {
          if (!autoActive()) return { data: fallbackSnapshot() };
          if (stored[cand.id]?.auto !== cand.round || !cand.round.pending) continue;
          try {
            const next = await autoCheck(detection, cand.id, cand.round, listAgents);
            if (!autoActive()) return { data: fallbackSnapshot() };
            if (stored[cand.id]?.auto === cand.round) {
              autoResults.push({ id: cand.id, round: cand.round, next });
            }
          } catch (e) {
            if (!closed) {
              try {
                orca.log("tokenpilot: auto-check error: " + String(e?.message ?? e).slice(0, 300));
              } catch {
              }
            }
          }
        }
      } else {
        switch (req.op) {
          case "open":
          case "scan":
            break;
          case "prefs": {
            if (req.lang && ["auto", "zh", "en"].includes(req.lang)) {
              prefs.lang = req.lang;
              await savePrefs();
            }
            break;
          }
          case "stats": {
            let changed = false;
            if (req.rtkRange && validRtkRange(req.rtkRange) === req.rtkRange && req.rtkRange !== prefs.rtkRange) {
              prefs.rtkRange = req.rtkRange;
              changed = true;
            }
            if (req.ecoRange && validEcoRange(req.ecoRange) === req.ecoRange && req.ecoRange !== prefs.ecoRange) {
              prefs.ecoRange = req.ecoRange;
              changed = true;
            }
            if (changed) await savePrefs();
            break;
          }
          case "resetStats": {
            orca.log(`tokenpilot: resetStats ${req.id}`);
            const result = await resetStats(env, req.id);
            if (result.ok) message = result.message;
            else {
              error = "unavailable";
              errorDetail = result.message;
            }
            break;
          }
          case "plan": {
            if (!req.repair) throw new PlanError("unsupported");
            pendingPlan = await buildPlan(req.repair, {
              env,
              rtkPath: detection.tools.rtk.path,
              proxyPort: detection.net.proxyPort,
              backups
            });
            preview = pendingPlan.preview;
            message = {
              zh: "\u8BF7\u6838\u5BF9\u5F71\u54CD\u8303\u56F4\uFF0C\u5E76\u5728\u4E24\u5206\u949F\u5185\u786E\u8BA4\u6216\u53D6\u6D88\u3002",
              en: "Review the impact and confirm or cancel within two minutes."
            };
            break;
          }
          case "cancel": {
            pendingPlan = void 0;
            message = {
              zh: "\u5DF2\u53D6\u6D88\u9884\u89C8\uFF0C\u672A\u5199\u5165\u4EFB\u4F55\u6587\u4EF6\u3002",
              en: "Preview cancelled; no file was written."
            };
            break;
          }
          case "apply": {
            const p = pendingPlan;
            pendingPlan = void 0;
            if (!p || !req.token || p.preview.token !== req.token)
              throw new PlanError("stale", {
                zh: "\u9884\u89C8\u5DF2\u5931\u6548\u6216\u5DF2\u53D6\u6D88\uFF0C\u8BF7\u91CD\u65B0\u751F\u6210\u9884\u89C8\u3002",
                en: "The preview expired or was cancelled; generate a new one."
              });
            const result = await p.commit();
            if (result.record) {
              backups[result.record.key] = result.record;
              await saveBackups();
            }
            if (result.removeKey) {
              delete backups[result.removeKey];
              await saveBackups();
            }
            message = {
              zh: "\u5DF2\u5199\u5165\u5E76\u5B8C\u6210\u590D\u68C0\uFF1B\u7ED3\u679C\u89C1\u4E0B\u65B9\u91CD\u65B0\u68C0\u6D4B\u540E\u7684\u72B6\u6001\u3002",
              en: "Written and re-checked; see the refreshed state below."
            };
            detection = await detectAll(env, backups, { fresh: true });
            break;
          }
          case "verify": {
            if (!AGENT_IDS.includes(req.id)) throw new PlanError("unsupported");
            const kinds = ["self", "explicit", "start", "check", "cancel"];
            if (!kinds.includes(req.kind)) throw new PlanError("unsupported");
            message = await handleVerify(req.id, req.kind, detection);
            syncAutoTimer();
            break;
          }
          default:
            throw new PlanError("unsupported");
        }
      }
    } catch (e) {
      if (e instanceof PlanError) {
        error = e.code;
        errorDetail = e.detail;
      } else {
        error = "unknown";
        try {
          orca.log("tokenpilot: action error: " + String(e?.message ?? e).slice(0, 300));
        } catch {
        }
      }
      if (req && req.op === "apply") {
        try {
          detection = await detectAll(env, backups, { fresh: true });
        } catch {
        }
      }
    }
    const det = detection;
    const [rtkCol, ecoCol] = await Promise.all([
      rtkStats(det.tools.rtk, prefs.rtkRange),
      ecoStats(det.tools.ecotokens, prefs.ecoRange)
    ]);
    if (autoPoll) {
      if (!autoActive()) return { data: fallbackSnapshot() };
      for (const r of autoResults) {
        if (stored[r.id]?.auto !== r.round || !r.round.pending) continue;
        stored[r.id].auto = r.next;
      }
      syncAutoTimer();
    }
    const views = buildViews(det, stored);
    const agents = det.agents.map((a) => {
      const v = views[a.id];
      if (a.state === "configured" && v.auto.phase === "verified")
        return { ...a, state: "verified" };
      return a;
    });
    const snapshot = {
      pluginVersion: VERSION,
      checkedAt: Date.now(),
      lang: prefs.lang,
      agents,
      stats: { rtk: rtkCol, ecotokens: ecoCol },
      verification: views,
      backups: Object.entries(backups).map(([key, b]) => ({ key, label: b.label, at: b.at })).sort((a, b) => b.at - a.at),
      watch: { events: ["agent.status.changed", "workspace.changed"] }
    };
    const clean = JSON.parse(JSON.stringify(snapshot));
    try {
      orca.panels.post("change", clean);
    } catch {
    }
    const reply = {
      data: clean,
      ...preview ? { plan: JSON.parse(JSON.stringify(preview)) } : {},
      ...message ? { message } : {},
      ...error ? { error, ...errorDetail ? { errorDetail } : {} } : {}
    };
    return JSON.parse(JSON.stringify(reply));
  }
  let tail = Promise.resolve();
  function enqueue(req, opts) {
    const task = tail.then(() => execute(req, opts));
    tail = task.then(
      () => {
      },
      () => {
      }
    );
    return task;
  }
  orca.panels.handle("tokenpilot", (req) => enqueue(req));
  function schedule() {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = void 0;
      if (!closed) void enqueue({ op: "scan" }, { fresh: false });
    }, 800);
  }
  const offAgent = orca.events.on("agent.status.changed", () => schedule());
  const offWorkspace = orca.events.on("workspace.changed", () => schedule());
  disposers.push(offAgent, offWorkspace);
  cleanup = () => {
    closed = true;
    lifecycle++;
    stopAutoTimer();
    if (timer) clearTimeout(timer);
    pendingPlan = void 0;
    for (const d of disposers) {
      try {
        d.dispose?.();
      } catch {
      }
    }
    disposers.length = 0;
    cleanup = void 0;
  };
}
var cleanup;
function deactivate() {
  cleanup?.();
}
export {
  deactivate,
  activate as default
};
/*! Bundled license information:

smol-toml/dist/error.js:
smol-toml/dist/primitive.js:
smol-toml/dist/date.js:
smol-toml/dist/extract.js:
smol-toml/dist/util.js:
smol-toml/dist/struct.js:
smol-toml/dist/parse.js:
smol-toml/dist/stringify.js:
smol-toml/dist/index.js:
  (*!
   * Copyright (c) Squirrel Chat et al., All rights reserved.
   * SPDX-License-Identifier: BSD-3-Clause
   *
   * Redistribution and use in source and binary forms, with or without
   * modification, are permitted provided that the following conditions are met:
   *
   * 1. Redistributions of source code must retain the above copyright notice, this
   *    list of conditions and the following disclaimer.
   * 2. Redistributions in binary form must reproduce the above copyright notice,
   *    this list of conditions and the following disclaimer in the
   *    documentation and/or other materials provided with the distribution.
   * 3. Neither the name of the copyright holder nor the names of its contributors
   *    may be used to endorse or promote products derived from this software without
   *    specific prior written permission.
   *
   * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
   * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
   * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
   * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
   * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
   * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
   * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
   * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
   * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
   * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
   *)
*/
