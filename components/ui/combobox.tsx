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
    onUnmatchedSubmit?: (inputValue: string) => void; // **NEW**: Prop to handle creation
    placeholder?: string;
    emptyText?: string;
}

export function Combobox({ options, value, onChange, onUnmatchedSubmit, placeholder, emptyText }: ComboboxProps) {
    const [open, setOpen] = React.useState(false)
    const [inputValue, setInputValue] = React.useState("")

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
        if (!open) setOpen(true);
    }

    const filteredOptions = React.useMemo(() => {
        if (!inputValue) return options;
        const lowercasedInput = inputValue.toLowerCase();
        return options.filter(option =>
            option.label.toLowerCase().includes(lowercasedInput)
        );
    }, [inputValue, options]);

    // **NEW**: Handles the submission when the input text doesn't match any option
    const handleCreateNew = () => {
        if (inputValue.trim() && onUnmatchedSubmit) {
            onUnmatchedSubmit(inputValue);
            setOpen(false);
        }
    };

    // **NEW**: Handles the "Enter" key press
    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            if (filteredOptions.length === 1) {
                handleSelect(filteredOptions[0].value);
            } else if (filteredOptions.length === 0) {
                handleCreateNew();
            }
        }
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <div className="relative">
                    <Input
                        value={inputValue}
                        onChange={handleInputChange}
                        onKeyDown={handleKeyDown} // Added keydown handler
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
