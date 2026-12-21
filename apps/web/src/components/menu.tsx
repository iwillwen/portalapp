// Adapted from shadcn/ui new-york-v4 Button and Dropdown Menu.
// Only the outline button and radio items are needed. Styles live in ../styles/navigation.css.
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Slot } from '@radix-ui/react-slot'
import { Check } from 'lucide-react'

export function Button({
  asChild = false,
  variant = 'outline',
  ...props
}: React.ComponentProps<'button'> & { asChild?: boolean; variant?: string }) {
  const Comp = asChild ? Slot : 'button'
  return <Comp data-slot="button" data-variant={variant} {...props} />
}

export const DropdownMenu = Menu.Root
export const DropdownMenuTrigger = Menu.Trigger
export const DropdownMenuRadioGroup = Menu.RadioGroup

export function DropdownMenuContent({
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof Menu.Content>) {
  return (
    <Menu.Portal>
      <Menu.Content data-slot="dropdown-menu-content" sideOffset={sideOffset} {...props} />
    </Menu.Portal>
  )
}

export function DropdownMenuRadioItem({
  children,
  ...props
}: React.ComponentProps<typeof Menu.RadioItem>) {
  return (
    <Menu.RadioItem data-slot="dropdown-menu-radio-item" {...props}>
      {children}
      <Menu.ItemIndicator asChild>
        <Check size={16} aria-hidden="true" />
      </Menu.ItemIndicator>
    </Menu.RadioItem>
  )
}
