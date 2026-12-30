"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

/**
 * Chuyển hướng liền mạch /seasons về Tab "Mùa giải" nằm trên Trang chủ (/?tab=seasons)
 */
export default function SeasonsRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/?tab=seasons");
  }, [router]);

  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <Loader2 className="w-8 h-8 animate-spin text-primary" />
    </div>
  );
}
