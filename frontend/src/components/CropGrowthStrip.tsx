import { Flower2, Leaf, Sprout, Wheat } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';

interface CropGrowthStripProps {
  currentStage: string | null;
}

const STAGES = [
  {
    id: 'sowing',
    label: 'Sowing',
    icon: Sprout,
    keywords: ['sow', 'seed', 'nursery', 'germinat', 'ropai', 'buai', 'beej', 'ankur'],
  },
  {
    id: 'growing',
    label: 'Growing',
    icon: Leaf,
    keywords: ['tiller', 'vegetative', 'leaf', 'stem', 'badh', 'patte', 'kall'],
  },
  {
    id: 'flowering',
    label: 'Flowering',
    icon: Flower2,
    keywords: ['flower', 'boot', 'panicle', 'ear', 'phool', 'baali', 'blossom'],
  },
  {
    id: 'harvest',
    label: 'Harvest',
    icon: Wheat,
    keywords: ['grain', 'milk', 'dough', 'ripen', 'matur', 'harvest', 'katai', 'pak'],
  },
] as const;

function detectStageIndex(stageText: string | null): number {
  if (!stageText) return -1;
  const low = stageText.toLowerCase();
  return STAGES.findIndex((s) => s.keywords.some((kw) => low.includes(kw)));
}

export default function CropGrowthStrip({ currentStage }: CropGrowthStripProps) {
  const activeIdx = detectStageIndex(currentStage);
  const reduce = useReducedMotion();

  return (
    <div className="growth-strip-wrap" aria-label="Detected crop stage tracker">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-sm)]">
        <span className="font-medium text-[var(--color-ink-2)]">Crop growth tracker</span>
        <span className="text-[var(--color-muted)]">
          {currentStage ? `Detected: ${currentStage}` : 'Highlights automatically when you mention stage'}
        </span>
      </div>
      <div className="growth-strip">
        {STAGES.map((stage, idx) => {
          const Icon = stage.icon;
          const isActive = activeIdx === idx;
          return (
            <motion.div
              key={stage.id}
              data-active={isActive ? 'true' : 'false'}
              animate={reduce ? undefined : { scale: isActive ? 1.02 : 1 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="growth-step"
            >
              <Icon size={18} aria-hidden="true" className="shrink-0" />
              <span>{stage.label}</span>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
