"use client"

import { RiSearchLine } from "@remixicon/react"

import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"

export function SearchInput({
  label,
  onChange,
  value,
}: {
  label: string
  onChange: (value: string) => void
  value: string
}) {
  return (
    <InputGroup className="w-full sm:w-64">
      <InputGroupAddon>
        <RiSearchLine />
      </InputGroupAddon>
      <InputGroupInput
        aria-label={label}
        placeholder={label}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </InputGroup>
  )
}
