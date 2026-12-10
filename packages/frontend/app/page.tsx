import { AdvancedSearch } from "@/components/advanced-search"
import { DiagramView } from "@/components/diagram-view"

export default async function Home(props: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const params = await props.searchParams
  return params.pane === "search" ? <AdvancedSearch /> : <DiagramView />
}
