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
    /** Styling for the text box (defaults to the RMA form's look). */
    inputClassName?: string;
}

export function Combobox({ options, value, onChange, onUnmatchedSubmit, placeholder, emptyText, inputClassName }: ComboboxProps) {
    const [open, setOpen] = React.useState(false)
    const [inputValue, setInputValue] = React.useState("")
    const [activeIndex, setActiveIndex] = React.useState(-1);

    React.useEffect(() => {
        const selectedOption = options.find(option => option.value === value);
        // If there's a selected option, show its label. Otherwise, show the raw value (which might be a new entry).
        setInputValue(selectedOption ? selectedOption.label : value);
    }, [value, options]);

    const handleSelect = (selectedValue: string) => {
        onChange(selectedValue);
        setOpen(false);
    };

    const handleCreateNew = () => {
        if (inputValue.trim()) {
            // If an onUnmatchedSubmit handler is provided, use it.
            if (onUnmatchedSubmit) {
                onUnmatchedSubmit(inputValue);
            } else {
                // Otherwise, just pass the raw input value up. This is the key fix.
                onChange(inputValue);
            }
        }
        setOpen(false);
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setInputValue(e.target.value);
        setActiveIndex(-1);
        if (!open) setOpen(true);
    };

    const filteredOptions = React.useMemo(() => {
        if (!inputValue) return options;
        const lowercasedInput = inputValue.toLowerCase();
        // Don't filter if the input value exactly matches an option's label
        if (options.some(option => option.label === inputValue)) {
            return options;
        }
        return options.filter(option =>
            option.label.toLowerCase().includes(lowercasedInput)
        );
    }, [inputValue, options]);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((prevIndex) => (prevIndex + 1) >= filteredOptions.length ? 0 : prevIndex + 1);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((prevIndex) => (prevIndex - 1) < 0 ? filteredOptions.length - 1 : prevIndex - 1);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (activeIndex >= 0 && activeIndex < filteredOptions.length) {
                handleSelect(filteredOptions[activeIndex].value);
            } else {
                handleCreateNew();
            }
        } else if (e.key === 'Escape') {
            setOpen(false);
        }
    };

    const handleBlur = () => {
        // When the user clicks away, we need to decide what the final value is.
        // If the typed value doesn't match any option, treat it as a new value.
        const perfectMatch = options.find(option => option.label === inputValue);
        if (!perfectMatch) {
            onChange(inputValue);
        }
        setOpen(false);
    }

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <div className="relative">
                    <Input
                        value={inputValue}
                        onChange={handleInputChange}
                        onKeyDown={handleKeyDown}
                        onBlur={handleBlur} // Handle clicking away
                        onClick={() => setOpen(true)}
                        placeholder={placeholder}
                        className={cn("w-full pr-10", inputClassName ?? "bg-gray-700 border-gray-600 text-white")}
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
                                    index === activeIndex && "bg-gray-700"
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

