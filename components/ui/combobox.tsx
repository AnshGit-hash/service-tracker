"use client"

import * as React from "react"
import { ChevronsUpDown, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

interface ComboboxProps {
    options: { value: string; label: string }[];
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    emptyText?: string;
}

export function Combobox({ options, value, onChange, placeholder, emptyText }: ComboboxProps) {
    const [open, setOpen] = React.useState(false)
    const [inputValue, setInputValue] = React.useState(value || "")
    const [filteredOptions, setFilteredOptions] = React.useState(options);

    // When the parent's value changes, update our internal input value
    React.useEffect(() => {
        setInputValue(value || "")
    }, [value])

    // Filter the options list based on what the user is typing
    React.useEffect(() => {
        const lowercasedInput = inputValue.toLowerCase();
        setFilteredOptions(
            options.filter(option =>
                option.label.toLowerCase().includes(lowercasedInput)
            )
        );
    }, [inputValue, options]);

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const text = e.target.value;
        setInputValue(text);
        onChange(text); // Allow free-form typing
        if (!open) {
            setOpen(true);
        }
    }

    const handleSelect = (optionValue: string) => {
        onChange(optionValue);
        setInputValue(optionValue);
        setOpen(false);
    }

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <div className="relative">
                <PopoverTrigger asChild>
                    <div className="relative">
                        <Input
                            value={inputValue}
                            onChange={handleInputChange}
                            placeholder={placeholder}
                            className="w-full bg-gray-700 border-gray-600 text-white pr-10"
                            // Open the popover when the user focuses the input
                            onFocus={() => setOpen(true)}
                        />
                        <Button
                            type="button"
                            variant="ghost"
                            role="combobox"
                            aria-expanded={open}
                            onClick={() => setOpen(o => !o)}
                            className="absolute right-0 top-0 h-full px-3 text-gray-400 hover:bg-transparent hover:text-white"
                        >
                            <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                    </div>
                </PopoverTrigger>
            </div>
            {/* **FIXED HERE**: The z-index is set very high to ensure it appears above all other modals. */}
            <PopoverContent
                className="w-[--radix-popover-trigger-width] p-0 bg-gray-800 border-gray-600 text-white z-[100]"
                // This prevents the popover from stealing focus from the input inside it
                onOpenAutoFocus={(e) => e.preventDefault()}
            >
                <div className="max-h-60 overflow-y-auto">
                    {filteredOptions.length > 0 ? (
                        filteredOptions.map((option) => (
                            <div
                                key={option.value}
                                onClick={() => handleSelect(option.value)}
                                className="relative flex cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-gray-700"
                            >
                                <Check
                                    className={cn(
                                        "mr-2 h-4 w-4",
                                        value === option.value ? "opacity-100" : "opacity-0"
                                    )}
                                />
                                {option.label}
                            </div>
                        ))
                    ) : (
                        <div className="py-6 text-center text-sm text-gray-400">
                            {emptyText || "No results found."}
                        </div>
                    )}
                </div>
            </PopoverContent>
        </Popover>
    )
}
