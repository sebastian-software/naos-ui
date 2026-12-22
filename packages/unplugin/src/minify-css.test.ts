import { describe, expect, it } from "vitest"

import { minifyCssFallback } from "./minify-css.js"

describe("minifyCssFallback (#582)", () => {
  describe("comments", () => {
    it.each([
      // Compound selectors stay compound.
      [".card/**/.active{a:b}", ".card.active{a:b}"],
      ["div/**/#id{a:b}", "div#id{a:b}"],
      ["a/**/:hover{a:b}", "a:hover{a:b}"],
      ["a/**/::before{a:b}", "a::before{a:b}"],
      ["a/**/[href]{a:b}", "a[href]{a:b}"],
      ["a/* 1 *//* 2 */.b{a:b}", "a.b{a:b}"],
      [":host/**/([open]){a:b}", ":host ([open]){a:b}"],
      // Real whitespace next to a comment is still a descendant combinator.
      [".card /**/.active{a:b}", ".card .active{a:b}"],
      [".card/**/ .active{a:b}", ".card .active{a:b}"],
      [".card /**/ > /**/ .active{a:b}", ".card>.active{a:b}"],
      // Tokens that would merge are kept apart.
      ["a{border:1px/**/solid}", "a{border:1px solid}"],
      ["a/**/b{a:b}", "a b{a:b}"],
      ["a{margin:10px/**/20px}", "a{margin:10px 20px}"],
      ["a{margin:10px/**/-2px}", "a{margin:10px -2px}"],
      ["a{margin:0/**/.5px}", "a{margin:0 .5px}"],
      ["a{margin:5/**/%}", "a{margin:5 %}"],
      ["a{background:red/**/url(a.png)}", "a{background:red url(a.png)}"],
      ["@media not/**/(hover){a{b:c}}", "@media not (hover){a{b:c}}"],
      ["a{--x:1//**/*2}", "a{--x:1/ *2}"],
      ["a{--x:é/**/a}", "a{--x:é a}"],
      // Nothing to separate.
      ["a{color:/**/red}", "a{color:red}"],
      ["a{color:red/**/!important}", "a{color:red!important}"],
      ["a{color:red/**/;/**/}", "a{color:red}"],
      ["a{font:var(--a)/**/var(--b)}", "a{font:var(--a)var(--b)}"],
      ['a{content:"a"/**/"b"}', 'a{content:"a""b"}'],
      ["/**/a{b:c}/**/", "a{b:c}"],
    ])("%s", (input, expected) => {
      expect(minifyCssFallback(input)).toBe(expected)
    })

    it("does not turn a comment into the whitespace calc() operators need", () => {
      expect(minifyCssFallback("a{width:calc(100% /**/-/**/ 10px)}")).toBe(
        "a{width:calc(100% - 10px)}",
      )
      // Invalid without whitespace, so it must not become valid.
      expect(minifyCssFallback("a{width:calc(100%/**/-/**/10px)}")).not.toContain("100% -")
    })
  })

  describe("escapes", () => {
    it.each([
      [".sm\\:/**/a{b:c}", ".sm\\: a{b:c}"],
      [".sm\\: .a{b:c}", ".sm\\: .a{b:c}"],
      [".a\\; .b{b:c}", ".a\\; .b{b:c}"],
      [".\\31 0{b:c}", ".\\31 0{b:c}"],
      [".\\31  .b{b:c}", ".\\31  .b{b:c}"],
    ])("%s", (input, expected) => {
      expect(minifyCssFallback(input)).toBe(expected)
    })
  })

  describe("empty custom properties", () => {
    it.each([
      ["a{--x: ;}", "a{--x: }"],
      ["a{--x: }", "a{--x: }"],
      ["a{--x:\n  ;\n}", "a{--x: }"],
      ["a{--x: ;;}", "a{--x: }"],
      ["a{--x: ; --y: 1}", "a{--x: ;--y:1}"],
      ["a{--x:/**/;--y:1}", "a{--x: ;--y:1}"],
      ["a{--x: /**/ ;}", "a{--x: }"],
      ["a{--x: !important;}", "a{--x: !important}"],
      ["a{--x: ; .b{--y: ;}}", "a{--x: ;.b{--y: }}"],
      ["@supports (--x: ){a{b:c}}", "@supports (--x: ){a{b:c}}"],
      // Values are still tight.
      ["a{--x: 1 ;}", "a{--x:1}"],
      ["a{--x: {b: c};}", "a{--x:{b:c}}"],
      ["a{color: red; }", "a{color:red}"],
    ])("%s", (input, expected) => {
      expect(minifyCssFallback(input)).toBe(expected)
    })
  })
})
