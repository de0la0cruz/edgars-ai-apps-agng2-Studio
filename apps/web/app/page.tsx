import { redirect } from "next/navigation";

export default function HomePage(): never {
  redirect(process.env.AGNG_CERG_LOCAL_OWNER === "true" ? "/studio" : "/corpus");
}
