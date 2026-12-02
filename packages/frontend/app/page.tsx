import { AdvancedSearch } from "@/components/advanced-search"
import { DiagramView } from "@/components/diagram-view"

export default async function Home(props: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const params = await props.searchParams
  const workspace = typeof params.workspace === "string" ? params.workspace : undefined
  return params.pane === "search" ? <AdvancedSearch workspace={workspace} /> : <DiagramView workspace={workspace} />
}
