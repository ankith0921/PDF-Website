
import SiteHeader from "@/components/site-header";
import HeroSection from "@/components/hero-section";
import ToolsSection from "@/components/tools-section";

export default function Home() {
  return (
    <>
      <SiteHeader />

      <main className="flex-1">
        <HeroSection />
        <ToolsSection />
      </main>
    </>
  );
}
