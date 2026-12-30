import { CatalogueDetailPage, catalogueDetailMetadata, type CatalogueDetailProps } from "@/components/catalogue-detail-page";

export const dynamic = "force-dynamic";
export function generateMetadata(props: CatalogueDetailProps) { return catalogueDetailMetadata(props, "serie"); }
export default function DetailPage(props: CatalogueDetailProps) { return CatalogueDetailPage(props, "serie"); }
