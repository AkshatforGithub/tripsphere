import { search } from "@/lib/catalog";
import { params, route } from "@/lib/http";

export const GET = route(async (req) => search(params(req)));
