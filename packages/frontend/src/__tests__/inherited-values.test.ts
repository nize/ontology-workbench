import { describe, expect, it } from "vitest"
import { splitInheritedValues } from "../lib/inherited-values"

describe("details panel inherited values", () => {
  const local = { value: "own", inheritedFrom: undefined }
  const parent = { value: "parent", inheritedFrom: "P" }
  const grandparent = { value: "grandparent", inheritedFrom: "G" }
  const compare = (a: string, b: string) => Number(a === "G") - Number(b === "G")
  it("shows all local values and places inherited values nearest first under Also", () => {
    expect(splitInheritedValues([grandparent, local, parent, local], compare)).toEqual({
      visible: [local, local], additional: [parent, grandparent]
    })
  })
  it("shows a complete inherited value even without a local declaration", () => {
    expect(splitInheritedValues([grandparent, parent], compare)).toEqual({ visible: [parent], additional: [grandparent] })
    expect(splitInheritedValues([parent], compare)).toEqual({ visible: [parent], additional: [] })
  })
})
