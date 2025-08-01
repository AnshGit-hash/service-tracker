"use client"

import * as React from "react"
import { ChevronsUpDown, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

interface ComboboxProps {
    options: { value: string; label: string }[];
    value: string; // This should be the ID
    onChange: (value: string) => void; // This should be called with the ID
    placeholder?: string;
    emptyText?: string;
}

export function Combobox({ options, value, onChange, placeholder, emptyText }: ComboboxProps) {
    const [open, setOpen] = React.useState(false)

    // Find the label of the currently selected value.
    const selectedLabel = React.useMemo(() => {
        return options.find(option => option.value === value)?.label || "";
    }, [value, options]);

    const [inputValue, setInputValue] = React.useState(selectedLabel);

    // When the selected value from the parent changes, update the input text to show the label.
    React.useEffect(() => {
        setInputValue(selectedLabel);
    }, [selectedLabel]);

    const handleSelect = (optionValue: string) => {
        onChange(optionValue); // Send the ID back to the parent
        setOpen(false);
    }

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setInputValue(e.target.value);
        if (!open) {
            setOpen(true);
        }
    }

    const filteredOptions = React.useMemo(() => {
        // If the input value exactly matches the selected label, show all options.
        // Otherwise, filter based on what the user is typing.
        if (inputValue === selectedLabel) {
            return options;
        }
        const lowercasedInput = inputValue.toLowerCase();
        return options.filter(option =>
            option.label.toLowerCase().includes(lowercasedInput)
        );
    }, [inputValue, options, selectedLabel]);

    // When the popover closes, if the input text doesn't match any option,
    // reset it to the currently selected value's label.
    const handleOpenChange = (isOpen: boolean) => {
        if (!isOpen) {
            setInputValue(selectedLabel);
        }
        setOpen(isOpen);
    }

    return (
        <Popover open={open} onOpenChange={handleOpenChange}>
            <div className="relative">
                <PopoverTrigger asChild>
                    <div className="relative">
                        <Input
                            value={inputValue}
                            onChange={handleInputChange}
                            placeholder={placeholder}
                            className="w-full bg-gray-700 border-gray-600 text-white pr-10"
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
            <PopoverContent
                className="w-[--radix-popover-trigger-width] p-0 bg-gray-800 border-gray-600 text-white z-[100]"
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
