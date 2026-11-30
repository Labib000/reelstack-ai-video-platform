import type { Interest } from '@reelstack/shared'
import { BriefcaseIcon, CameraIcon, ClapperboardIcon, Code2Icon, FlaskConicalIcon, type LucideIcon, MusicIcon, PaletteIcon, UtensilsCrossedIcon } from 'lucide-react'

/** One icon per topic: signup interests and video categories share the list. */
export const INTEREST_ICONS: Record<Interest, LucideIcon> = {
  Programming: Code2Icon,
  Science: FlaskConicalIcon,
  Design: PaletteIcon,
  'Film & editing': ClapperboardIcon,
  Food: UtensilsCrossedIcon,
  Business: BriefcaseIcon,
  Photography: CameraIcon,
  Music: MusicIcon,
}
