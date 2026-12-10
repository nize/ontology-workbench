"use client"

import { createContext } from "react"

/** Reveal requests are explicit even if the entity is already selected. */
export const RevealType = createContext<((iri: string) => void) | null>(null)
