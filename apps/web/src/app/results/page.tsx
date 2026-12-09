import { redirect } from "next/navigation";

/** Results live on each campaign's dashboard. This address only sends old links there. */
export default function ResultsMoved() { redirect("/campaigns"); }
