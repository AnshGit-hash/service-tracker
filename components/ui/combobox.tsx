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
    onUnmatchedSubmit?: (inputValue: string) => void;
    placeholder?: string;
    emptyText?: string;
}

export function Combobox({ options, value, onChange, onUnmatchedSubmit, placeholder, emptyText }: ComboboxProps) {
    const [open, setOpen] = React.useState(false)
    const [inputValue, setInputValue] = React.useState("")
    const [activeIndex, setActiveIndex] = React.useState(-1); // To track highlighted option

    React.useEffect(() => {
        const selectedLabel = options.find(option => option.value === value)?.label || "";
        setInputValue(selectedLabel);
    }, [value, options]);

    const handleSelect = (optionValue: string) => {
        onChange(optionValue);
        setOpen(false);
    }

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setInputValue(e.target.value);
        setActiveIndex(-1); // Reset active index on input change
        if (!open) setOpen(true);
    }

    const filteredOptions = React.useMemo(() => {
        if (!inputValue) return options;
        const lowercasedInput = inputValue.toLowerCase();
        return options.filter(option =>
            option.label.toLowerCase().includes(lowercasedInput)
        );
    }, [inputValue, options]);

    const handleCreateNew = () => {
        if (inputValue.trim() && onUnmatchedSubmit) {
            onUnmatchedSubmit(inputValue);
            setOpen(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((prevIndex) => {
                const newIndex = prevIndex + 1;
                // Loop back to the start if at the end
                return newIndex >= filteredOptions.length ? 0 : newIndex;
            });
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((prevIndex) => {
                const newIndex = prevIndex - 1;
                // Loop to the end if at the start
                return newIndex < 0 ? filteredOptions.length - 1 : newIndex;
            });
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (activeIndex >= 0 && activeIndex < filteredOptions.length) {
                // If an option is highlighted, select it
                handleSelect(filteredOptions[activeIndex].value);
            } else if (filteredOptions.length === 1) {
                // If only one option is left, select it
                handleSelect(filteredOptions[0].value);
            } else if (filteredOptions.length === 0) {
                // If no options, create a new one
                handleCreateNew();
            }
        } else if (e.key === 'Escape') {
            setOpen(false);
        }
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <div className="relative">
                    <Input
                        value={inputValue}
                        onChange={handleInputChange}
                        onKeyDown={handleKeyDown}
                        placeholder={placeholder}
                        className="w-full bg-gray-700 border-gray-600 text-white pr-10"
                    // The onFocus handler was removed from here to fix the blinking issue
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
            <PopoverContent
                className="w-[--radix-popover-trigger-width] p-0 bg-gray-800 border-gray-600 text-white z-[100]"
                onOpenAutoFocus={(e) => e.preventDefault()}
            >
                <div className="max-h-60 overflow-y-auto">
                    {filteredOptions.length > 0 ? (
                        filteredOptions.map((option, index) => (
                            <div
                                key={option.value}
                                onClick={() => handleSelect(option.value)}
                                className={cn(
                                    "relative flex cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-gray-700",
                                    index === activeIndex && "bg-gray-700" // Style for the active item
                                )}
                            >
                                <Check className={cn("mr-2 h-4 w-4", value === option.value ? "opacity-100" : "opacity-0")} />
                                {option.label}
                            </div>
                        ))
                    ) : (
                        <div className="p-1">
                            <button
                                type="button"
                                onClick={handleCreateNew}
                                className="w-full text-left relative flex cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-gray-700"
                            >
                                {emptyText || `Create "${inputValue}"`}
                            </button>
                        </div>
                    )}
                </div>
            </PopoverContent>
        </Popover>
    )
}
