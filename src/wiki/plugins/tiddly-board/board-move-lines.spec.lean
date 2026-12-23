import «board-move-lines.types»

theorem moveLines_perm {lines lead : Array String} {start stop dest : Nat} (h₁ : start ≤ stop) (h₂ : stop ≤ lines.size)
    (h₃ : dest ≤ lines.size) (h₄ : dest ≤ start ∨ dest ≥ stop) :
    (Pure.moveLines lines start stop dest lead).toList.Perm (lines ++ lead).toList := by
  unfold Pure.moveLines
  split
  · have h : lines.extract 0 dest ++ lines.extract dest start ++ lines.extract start stop ++
        lines.extract stop lines.size = lines := by
      simp [Array.extract_append_extract, *]
    conv_rhs => rw [← h]
    simp only [Array.toList_append, List.perm_iff_count, List.count_append]
    omega
  · have h₅ : stop ≤ dest := by omega
    have h : lines.extract 0 start ++ lines.extract start stop ++ lines.extract stop dest ++
        lines.extract dest lines.size = lines := by
      simp [Array.extract_append_extract, *]
    conv_rhs => rw [← h]
    simp only [Array.toList_append, List.perm_iff_count, List.count_append]
    omega
