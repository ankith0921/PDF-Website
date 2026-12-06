
import SiteHeader from "@/components/site-header";
import HeroSection from "@/components/hero-section";
import ToolsSection from "@/components/tools-section";
import AdSlot from "@/components/ads/ad-slot";
import SiteFooter from "@/components/site-footer";

export default function Home() {
  return (
    <>
      <SiteHeader />

      <main className="flex-1">
        <HeroSection />

        <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-10">
          <AdSlot placement="homepage" />
        </div>

        <ToolsSection />
      </main>

      <SiteFooter />
    </>
  );
}
